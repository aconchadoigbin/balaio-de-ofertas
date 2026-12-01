// PASSO 2: este é o robô. Ele vira uma "Edge Function" chamada achadinhos no Supabase.
// IMPORTANTE: nos ajustes da função, DESLIGUE "Enforce JWT verification" (Verify JWT).
//
// Segredos (Edge Functions > Secrets). Coloque só os que você já tiver:
//   PAINEL_SENHA       -> uma senha que você inventa para abrir a página (obrigatório)
//   ML_CLIENT_ID       -> o "App ID" do seu aplicativo no Mercado Livre Developers
//   ML_CLIENT_SECRET   -> a "Secret Key" desse aplicativo
//   SHOPEE_APP_ID      -> o App ID da Shopee Open API (quando a Shopee aprovar)
//   SHOPEE_SECRET      -> o Secret da Shopee Open API

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SENHA = Deno.env.get("PAINEL_SENHA") ?? "";
const SHOPEE_ID = Deno.env.get("SHOPEE_APP_ID") ?? "";
const SHOPEE_SECRET = Deno.env.get("SHOPEE_SECRET") ?? "";
const ML_ID = Deno.env.get("ML_CLIENT_ID") ?? "";
const ML_SECRET = Deno.env.get("ML_CLIENT_SECRET") ?? "";
const ML_VOLTA = `${SUPABASE_URL}/functions/v1/achadinhos/ml-callback`;

const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-senha, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function resposta(dados: unknown, status = 200) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function paginaSimples(titulo: string, texto: string) {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titulo}</title><body style="font:18px/1.5 system-ui;padding:32px 16px;max-width:520px;margin:auto">
<h1 style="font-size:24px">${titulo}</h1><p>${texto}</p></body>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function sha256(texto: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const centavos = (n: number) => Math.round(n * 100) / 100;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- configurações guardadas no banco ----------

async function lerConfig(chave: string) {
  const { data } = await db.from("config").select("valor").eq("chave", chave).maybeSingle();
  return data?.valor ?? null;
}

async function gravarConfig(chave: string, valor: string | null) {
  if (valor === null) await db.from("config").delete().eq("chave", chave);
  else await db.from("config").upsert({ chave, valor });
}

async function lerAjustes() {
  const { data } = await db.from("ajustes").select("chave, valor");
  const a: Record<string, number> = {
    desconto_minimo: 15, queda_minima: 10, nota_minima: 4.5, preco_maximo: 300, dias_para_repetir: 15, dias_modelo: 7,
  };
  for (const linha of data ?? []) a[linha.chave] = num(linha.valor);
  return a;
}

// Formato comum de produto, venha de qual loja vier
type Produto = {
  loja: string;
  item_id: string;
  nome: string;
  preco: number;
  preco_antigo: number | null;
  preco_max: number | null; // anúncio com variações (kit de 10, 20, 50...): o maior preço
  desconto: number;
  vendas: number;
  nota: number | null;
  comissao: number | null;
  foto: string | null;
  link: string;
  precisa_link: boolean;
};

// ---------- SHOPEE ----------

async function shopee(query: string, variables: Record<string, unknown> = {}) {
  const payload = JSON.stringify({ query, variables });
  const ts = Math.floor(Date.now() / 1000);
  const assinatura = await sha256(`${SHOPEE_ID}${ts}${payload}${SHOPEE_SECRET}`);
  const r = await fetch("https://open-api.affiliate.shopee.com.br/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `SHA256 Credential=${SHOPEE_ID}, Timestamp=${ts}, Signature=${assinatura}`,
    },
    body: payload,
  });
  const json = await r.json();
  if (json.errors?.length) throw new Error("Shopee: " + json.errors.map((e: any) => e.message).join("; "));
  return json.data;
}

const BUSCA_SHOPEE = `query Busca($palavra: String, $pagina: Int, $limite: Int) {
  productOfferV2(keyword: $palavra, sortType: 2, page: $pagina, limit: $limite) {
    nodes {
      itemId productName price priceMin priceMax priceDiscountRate
      sales ratingStar commissionRate imageUrl offerLink shopName
    }
  }
}`;

const CAMPOS_SHOPEE = `itemId productName price priceMin priceMax priceDiscountRate
      sales ratingStar commissionRate imageUrl offerLink shopName`;

async function buscarShopee(palavra: string): Promise<Produto[]> {
  const dados = await shopee(BUSCA_SHOPEE, { palavra, pagina: 1, limite: 50 });
  return (dados?.productOfferV2?.nodes ?? []).map(produtoShopee);
}

// Um produto específico da Shopee (favorito), pelo número da loja e do produto
async function produtoShopeePorId(shopId: string, itemId: string): Promise<Produto | null> {
  if (!/^\d+$/.test(shopId) || !/^\d+$/.test(itemId)) return null;
  const dados = await shopee(`{ productOfferV2(shopId: ${shopId}, itemId: ${itemId}, limit: 1) { nodes { ${CAMPOS_SHOPEE} } } }`);
  const n = dados?.productOfferV2?.nodes?.[0];
  return n ? produtoShopee(n) : null;
}

function produtoShopee(n: any): Produto {
  {
    const preco = num(n.priceMin || n.price);
    const desconto = Math.round(num(n.priceDiscountRate));
    const antigo = desconto > 0 && desconto < 100 ? centavos(preco / (1 - desconto / 100)) : null;
    return {
      loja: "shopee",
      item_id: String(n.itemId),
      nome: String(n.productName ?? "").slice(0, 200),
      preco,
      preco_antigo: antigo,
      preco_max: num(n.priceMax) > preco * 1.02 ? centavos(num(n.priceMax)) : null,
      desconto,
      vendas: Math.round(num(n.sales)),
      nota: num(n.ratingStar) || null,
      comissao: num(n.commissionRate) || null,
      foto: n.imageUrl ?? null,
      link: n.offerLink,
      precisa_link: false, // a Shopee já devolve o link de afiliada
    };
  }
}

async function linkAfiliadoShopee(url: string) {
  const dados = await shopee(
    `mutation Link($url: String!) { generateShortLink(input: { originUrl: $url, subIds: ["grupo"] }) { shortLink } }`,
    { url },
  );
  return dados?.generateShortLink?.shortLink as string;
}

// ---------- MERCADO LIVRE ----------

type TokensML = { access_token: string; refresh_token: string; expira: number };

async function pedirTokenML(campos: Record<string, string>): Promise<TokensML> {
  const r = await fetch("https://api.mercadolibre.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: ML_ID, client_secret: ML_SECRET, ...campos }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) {
    throw new Error("Mercado Livre não aceitou a conexão: " + (j.message || j.error || r.status));
  }
  const tokens = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expira: Date.now() + num(j.expires_in) * 1000,
  };
  await gravarConfig("ml_tokens", JSON.stringify(tokens));
  return tokens;
}

// Devolve um token válido, renovando sozinho quando está para vencer (dura 6 horas)
async function tokenML(): Promise<string | null> {
  if (!ML_ID || !ML_SECRET) return null;
  const salvo = await lerConfig("ml_tokens");
  if (!salvo) return null;
  const t: TokensML = JSON.parse(salvo);
  if (t.expira > Date.now() + 5 * 60000) return t.access_token;
  const novo = await pedirTokenML({ grant_type: "refresh_token", refresh_token: t.refresh_token });
  return novo.access_token;
}

// Coloca o seu código de afiliada (matt_tool, matt_word...) no link do produto
function linkML(permalink: string, parametros: string | null) {
  if (!parametros) return permalink;
  const u = new URL(permalink);
  for (const [k, v] of new URLSearchParams(parametros)) u.searchParams.set(k, v);
  return u.toString();
}

async function buscarML(palavra: string, token: string, parametros: string | null): Promise<Produto[]> {
  const r = await fetch(
    `https://api.mercadolibre.com/sites/MLB/search?q=${encodeURIComponent(palavra)}&limit=50`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Livre respondeu ${r.status}: ${j.message || j.error || "sem detalhe"}`);
  return (j.results ?? [])
    .filter((n: any) => !n.condition || n.condition === "new")
    .map((n: any) => {
      const preco = num(n.price);
      const antigo = num(n.original_price) > preco ? num(n.original_price) : null;
      const foto = n.thumbnail ? String(n.thumbnail).replace(/^http:/, "https:").replace(/-I\.(jpg|webp)$/, "-O.$1") : null;
      return {
        loja: "mercadolivre",
        item_id: String(n.id),
        nome: String(n.title ?? "").slice(0, 200),
        preco,
        preco_antigo: antigo,
        preco_max: null,
        desconto: antigo ? Math.round((1 - preco / antigo) * 100) : 0,
        vendas: Math.round(num(n.sold_quantity)),
        nota: null,
        comissao: null,
        foto,
        link: linkML(n.permalink, parametros),
        precisa_link: !parametros, // sem o seu código, você cola o link na hora de postar
      };
    });
}

// Produtos específicos do Mercado Livre (favoritos), até 20 por vez.
// Usa /items/bulk (o /items?ids= antigo foi desligado em 25/10/2026). Se o bulk falhar,
// consulta um por um em /items/{id}.
function anuncioML(n: any, parametros: string | null): Produto {
  const preco = num(n.price);
  const antigo = num(n.original_price) > preco ? num(n.original_price) : null;
  const foto = n.pictures?.[0]?.secure_url ?? (n.thumbnail ? String(n.thumbnail).replace(/^http:/, "https:") : null);
  return {
    loja: "mercadolivre", item_id: String(n.id), nome: String(n.title ?? "").slice(0, 200), preco,
    preco_antigo: antigo, preco_max: null, desconto: antigo ? Math.round((1 - preco / antigo) * 100) : 0,
    vendas: Math.round(num(n.sold_quantity)), nota: null, comissao: null, foto,
    link: linkML(n.permalink, parametros), precisa_link: !parametros,
  };
}

async function produtosMLPorId(ids: string[], token: string, parametros: string | null): Promise<Produto[]> {
  if (!ids.length) return [];
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  let anuncios: any[] = [];
  try {
    const r = await fetch(`https://api.mercadolibre.com/items/bulk?ids=${ids.map(encodeURIComponent).join(",")}`, auth);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const lista = Array.isArray(j) ? j : (j.results ?? j.items ?? []);
    // aceita tanto [{code, body}] quanto a lista direta de anúncios
    anuncios = lista.map((x: any) => (x && "body" in x ? (x.code === 200 ? x.body : null) : x)).filter(Boolean);
  } catch {
    for (const id of ids) {
      const r = await fetch(`https://api.mercadolibre.com/items/${encodeURIComponent(id)}`, auth);
      if (r.ok) anuncios.push(await r.json());
      else await r.body?.cancel();
    }
  }
  return anuncios.filter((n) => n?.id && n.status === "active").map((n) => anuncioML(n, parametros));
}

// Descobre loja e número do produto a partir de um link colado
function lerLinkProduto(link: string) {
  const u = decodeURIComponent(link);
  let m = u.match(/shopee\.com\.br\/(?:.*-i\.|product\/)(\d+)[.\/](\d+)/);
  if (m) return { loja: "shopee", shop_id: m[1], item_id: m[2] };
  m = u.match(/\b(MLB)-?(\d{6,})/i);
  if (m) return { loja: "mercadolivre", shop_id: null, item_id: "MLB" + m[2] };
  return null;
}

// Lê um link de afiliada seu (até os curtinhos meli.la) e separa o seu código
async function descobrirParametrosML(link: string) {
  let url = link.trim();
  for (let i = 0; i < 5; i++) {
    const u = new URL(url);
    const meus = [...u.searchParams].filter(([k]) => k.startsWith("matt_"));
    if (meus.length) return new URLSearchParams(meus).toString();
    const r = await fetch(url, { redirect: "manual" });
    const prox = r.headers.get("location");
    await r.body?.cancel();
    if (!prox) break;
    url = new URL(prox, url).toString();
  }
  return null;
}

// textos que você escreveu (texto inicial + variações): só frases, no máximo 12
function limparTextos(v: unknown) {
  const lista = (Array.isArray(v) ? v : []).map((t) => String(t ?? "").trim().slice(0, 600)).filter(Boolean).slice(0, 12);
  return lista.length ? lista : null;
}

// ---------- relevância: tira produto nada a ver ----------

const semAcento = (t: string) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const PEQUENAS = new Set(["de", "da", "do", "das", "dos", "para", "pra", "com", "e", "em", "kit"]);

// O nome do produto precisa ter a palavra principal da busca ("calça" em "calça branca")
// e não pode ter nenhuma palavra proibida ("whisky", "meia calça"...)
function relevante(nome: string, busca: string, proibidas: string[]) {
  const n = semAcento(nome);
  if (proibidas.some((p) => n.includes(p))) return false;
  const principal = semAcento(busca).split(/\s+/).find((w) => w.length >= 3 && !PEQUENAS.has(w) && !/^\d+$/.test(w));
  return !principal || n.includes(principal.replace(/s$/, ""));
}

async function lerProibidas() {
  const { data } = await db.from("bloqueadas").select("palavra");
  return (data ?? []).map((b: any) => semAcento(b.palavra).trim()).filter(Boolean);
}

// A Shopee às vezes responde "System Error" quando perguntamos rápido demais: espera e tenta de novo
async function comPaciencia<T>(fazer: () => Promise<T>, prazo: number): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try { return await fazer(); }
    catch (err) {
      const msg = (err as Error).message;
      const passageiro = /10000|system error|too many|rate|timeout|429|5\d\d/i.test(msg);
      if (!passageiro || tentativa >= 3 || Date.now() + 3000 * tentativa > prazo) throw err;
      await espera(2000 * tentativa);
    }
  }
}

// ---------- o coração do robô: compara preços e escolhe as ofertas ----------

async function processar(produtos: Produto[], palavra: string, ajustes: Record<string, number>, favorito = false) {
  const vistos = new Set<string>();
  produtos = produtos.filter((p) => {
    if (!p.link || p.preco <= 0 || vistos.has(p.item_id)) return false; // às vezes a loja repete o produto
    vistos.add(p.item_id);
    return true;
  });
  if (!produtos.length) return { novas: 0, atualizadas: 0, baixaram: 0 };
  const loja = produtos[0].loja;
  // produtos que você removeu nunca mais entram
  const { data: fora } = await db.from("removidos").select("item_id").eq("loja", loja).in("item_id", produtos.map((p) => p.item_id));
  const removidos = new Set((fora ?? []).map((r: any) => r.item_id));
  produtos = produtos.filter((p) => !removidos.has(p.item_id));
  if (!produtos.length) return { novas: 0, atualizadas: 0, baixaram: 0 };
  const ids = produtos.map((p) => p.item_id);
  const agora = new Date().toISOString();

  // 1) acompanha o preço de tudo que apareceu, mesmo o que não virou oferta
  const { data: antes } = await db.from("acompanhados")
    .select("item_id, ultimo_preco, menor_preco, maior_preco").eq("loja", loja).in("item_id", ids);
  const visto = new Map((antes ?? []).map((a: any) => [a.item_id, a]));

  const acompanhar = [], historico = [];
  const queda = new Map<string, { pct: number; de: number }>();
  for (const p of produtos) {
    const a: any = visto.get(p.item_id);
    if (a && num(a.ultimo_preco) > p.preco) {
      queda.set(p.item_id, { pct: Math.round((1 - p.preco / num(a.ultimo_preco)) * 100), de: num(a.ultimo_preco) });
    }
    if (!a || num(a.ultimo_preco) !== p.preco) historico.push({ loja, item_id: p.item_id, preco: p.preco });
    acompanhar.push({
      loja, item_id: p.item_id, nome: p.nome, ultimo_preco: p.preco, visto_em: agora,
      menor_preco: a ? Math.min(num(a.menor_preco), p.preco) : p.preco,
      maior_preco: a ? Math.max(num(a.maior_preco), p.preco) : p.preco,
    });
  }
  await db.from("acompanhados").upsert(acompanhar, { onConflict: "loja,item_id" });
  if (historico.length) await db.from("precos").insert(historico);

  // 2) escolhe o que vale a pena: desconto bom OU preço que acabou de cair
  const boas = produtos
    .map((p) => {
      const q = queda.get(p.item_id);
      if (q && q.pct >= ajustes.queda_minima && q.pct > p.desconto) {
        return { ...p, preco_antigo: centavos(q.de), desconto: q.pct, baixou: true };
      }
      return { ...p, baixou: false };
    })
    .filter((o) =>
      (favorito || o.baixou || o.desconto >= ajustes.desconto_minimo) &&
      (favorito || o.preco <= ajustes.preco_maximo) &&
      (o.nota === null || o.nota >= ajustes.nota_minima)
    );
  if (!boas.length) return { novas: 0, atualizadas: 0, baixaram: 0 };

  // 3) não repete o que já foi postado há pouco nem o que você pulou
  const { data: existentes } = await db.from("ofertas")
    .select("item_id, status, postada_em, link, precisa_link, palavra").eq("loja", loja).in("item_id", boas.map((o) => o.item_id));
  const mapa = new Map((existentes ?? []).map((e: any) => [e.item_id, e]));
  const limiteRepetir = Date.now() - ajustes.dias_para_repetir * 86400000;

  const gravar = [];
  let novas = 0, atualizadas = 0, baixaram = 0;
  for (const o of boas) {
    const e: any = mapa.get(o.item_id);
    const linha: any = { ...o, palavra, status: "nova", encontrada_em: agora, postada_em: null };
    if (e?.palavra === "favorito") linha.palavra = "favorito"; // favorito continua favorito
    if (e) {
      if (e.status === "ignorada" && !o.baixou) continue; // pulada só volta se o preço cair
      if (e.status === "postada" && e.postada_em && new Date(e.postada_em).getTime() > limiteRepetir) continue;
      if (!e.precisa_link && o.precisa_link) { linha.link = e.link; linha.precisa_link = false; } // guarda o link que você colou
      atualizadas++;
    } else novas++;
    if (o.baixou) baixaram++;
    gravar.push(linha);
  }
  if (gravar.length) {
    const { error } = await db.from("ofertas").upsert(gravar, { onConflict: "loja,item_id" });
    if (error) throw new Error(error.message);
  }
  return { novas, atualizadas, baixaram };
}

// O Supabase só deixa a função rodar ~150 segundos. Se não der tempo de buscar tudo,
// o robô guarda o que faltou e chama a si mesmo para continuar (até 6 rodadas).
const LIMITE_RODADA = 105_000;

async function buscar(rodada = 1) {
  const inicio = Date.now(), prazo = inicio + LIMITE_RODADA;
  const ajustes = await lerAjustes();
  const proibidas = await lerProibidas();
  let lista: string[];
  if (rodada > 1) {
    lista = JSON.parse((await lerConfig("busca_pendente")) ?? "[]");
  } else {
    const { data: palavras } = await db.from("palavras").select("palavra").eq("ativa", true);
    lista = (palavras ?? []).map((p: any) => p.palavra);
  }
  const erros: string[] = [];
  const total = { novas: 0, atualizadas: 0, baixaram: 0 };

  const lojas: { nome: string; buscar: (p: string) => Promise<Produto[]> }[] = [];
  if (SHOPEE_ID && SHOPEE_SECRET) lojas.push({ nome: "Shopee", buscar: buscarShopee });
  let token: string | null = null, parametros: string | null = null;
  try {
    token = await tokenML();
    if (token) {
      parametros = await lerConfig("ml_parametros");
      const t = token, p = parametros;
      lojas.push({ nome: "Mercado Livre", buscar: (q) => buscarML(q, t, p) });
    }
  } catch (err) {
    erros.push((err as Error).message + " Conecte o Mercado Livre de novo em Ajustes.");
  }
  if (!lojas.length) {
    return { ...total, erros: erros.length ? erros : ["Nenhuma loja conectada ainda. Veja a aba Ajustes."], lojas: [] };
  }

  // primeiro os favoritos (só na primeira rodada)
  const { data: favoritos } = rodada === 1 ? await db.from("favoritos").select("*").eq("ativo", true) : { data: [] };
  const somar = (r: { novas: number; atualizadas: number; baixaram: number }) => {
    total.novas += r.novas; total.atualizadas += r.atualizadas; total.baixaram += r.baixaram;
  };
  const favShopee = (favoritos ?? []).filter((f: any) => f.loja === "shopee");
  const favML = (favoritos ?? []).filter((f: any) => f.loja === "mercadolivre");
  if (SHOPEE_ID && SHOPEE_SECRET && favShopee.length) {
    const achados: Produto[] = [];
    for (const f of favShopee) {
      try {
        const p = await comPaciencia(() => produtoShopeePorId(f.shop_id, f.item_id), prazo);
        if (p) achados.push(p); else erros.push(`Favorito "${f.nome || f.item_id}": não está disponível na Shopee agora.`);
      } catch (err) { erros.push(`Favorito "${f.nome || f.item_id}": ${(err as Error).message}`); }
      await espera(400);
    }
    try { somar(await processar(achados, "favorito", ajustes, true)); } catch (err) { erros.push("Favoritos Shopee: " + (err as Error).message); }
  }
  if (token && favML.length) {
    try {
      for (let i = 0; i < favML.length; i += 20) {
        const lote = await produtosMLPorId(favML.slice(i, i + 20).map((f: any) => f.item_id), token, parametros);
        somar(await processar(lote, "favorito", ajustes, true));
      }
    } catch (err) { erros.push("Favoritos Mercado Livre: " + (err as Error).message); }
  }

  let descartadas = 0;
  const faltam = [...lista];
  while (faltam.length && Date.now() < prazo) {
    const palavra = faltam.shift()!;
    await Promise.all(lojas.map(async (loja) => {
      try {
        const achados = await comPaciencia(() => loja.buscar(palavra), prazo);
        const bons = achados.filter((p) => relevante(p.nome, palavra, proibidas));
        descartadas += achados.length - bons.length;
        somar(await processar(bons, palavra, ajustes));
      } catch (err) {
        const msg = (err as Error).message;
        // erro passageiro bem no fim do tempo: deixa a palavra para a próxima rodada
        if (/10000|system error|too many|rate|timeout|429|5\d\d/i.test(msg) && Date.now() > prazo - 6000 && !faltam.includes(palavra)) faltam.push(palavra);
        else erros.push(`${loja.nome}, "${palavra}": ${msg}`);
      }
    }));
    await espera(600); // calma com as lojas
  }

  const continua = faltam.length > 0 && rodada < 6;
  await gravarConfig("busca_pendente", continua ? JSON.stringify(faltam) : null);
  if (continua) {
    // chama a si mesmo para buscar o resto, sem esperar a resposta
    const proxima = fetch(`${SUPABASE_URL}/functions/v1/achadinhos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-senha": SENHA },
      body: JSON.stringify({ acao: "buscar", rodada: rodada + 1 }),
    }).then((r) => r.body?.cancel()).catch(() => {});
    // @ts-ignore EdgeRuntime existe nas Edge Functions do Supabase
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(proxima);
    await espera(500);
  } else {
    await db.rpc("limpar_ofertas_velhas");
  }
  return { ...total, descartadas, erros, lojas: lojas.map((l) => l.nome), rodada, faltam: faltam.length, continua };
}

// ---------- o que a página pede ----------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);

  // O Mercado Livre manda você de volta para cá depois que você autoriza
  if (url.pathname.endsWith("/ml-callback")) {
    try {
      if (!SENHA || url.searchParams.get("state") !== await sha256("ml:" + SENHA)) {
        return paginaSimples("Ops", "Esse link de conexão não é válido. Volte no painel e toque em Conectar de novo.");
      }
      const code = url.searchParams.get("code");
      if (!code) return paginaSimples("Ops", "O Mercado Livre não autorizou. Tente de novo pelo painel.");
      await pedirTokenML({ grant_type: "authorization_code", code, redirect_uri: ML_VOLTA });
      return paginaSimples("Mercado Livre conectado ✅", "Pronto! Pode fechar esta página e voltar para o painel.");
    } catch (err) {
      return paginaSimples("Ops", (err as Error).message);
    }
  }

  if (!SENHA || req.headers.get("x-senha") !== SENHA) {
    return resposta({ erro: "Senha errada" }, 401);
  }

  try {
    const corpo = await req.json().catch(() => ({}));
    const acao = corpo.acao ?? "buscar";

    if (acao === "buscar") return resposta(await buscar(Math.max(1, Math.min(6, num(corpo.rodada) || 1))));

    if (acao === "listar") {
      const { data, error } = await db
        .from("ofertas")
        .select("*")
        .eq("status", corpo.status ?? "nova")
        .order(corpo.status === "postada" ? "postada_em" : "encontrada_em", { ascending: false })
        .limit(500);
      if (error) throw error;
      const { data: palavras } = await db.from("palavras").select("*").order("palavra");
      const ajustes = await lerAjustes();
      // menor preço que você já anunciou no grupo, para cada produto da lista
      const ids = (data ?? []).map((o: any) => o.item_id);
      const { data: posts } = ids.length
        ? await db.from("postagens").select("loja, item_id, preco, postada_em").in("item_id", ids)
        : { data: [] };
      const menor = new Map<string, number>();
      const ultimoPost = new Map<string, { preco: number; em: string }>();
      for (const p of posts ?? []) {
        const k = p.loja + "|" + p.item_id;
        menor.set(k, Math.min(menor.get(k) ?? Infinity, num(p.preco)));
        const u = ultimoPost.get(k);
        if (!u || p.postada_em > u.em) ultimoPost.set(k, { preco: num(p.preco), em: p.postada_em });
      }
      // nas postadas: preço de quando você postou x preço que o robô viu por último
      const atual = new Map<string, { preco: number; em: string }>();
      if (corpo.status === "postada" && ids.length) {
        const { data: vistos } = await db.from("acompanhados").select("loja, item_id, ultimo_preco, visto_em").in("item_id", ids);
        for (const a of vistos ?? []) atual.set(a.loja + "|" + a.item_id, { preco: num(a.ultimo_preco), em: a.visto_em });
      }
      const ofertas = (data ?? []).map((o: any) => {
        const k = o.loja + "|" + o.item_id;
        const extra = corpo.status === "postada"
          ? {
            preco_postado: ultimoPost.get(k)?.preco ?? num(o.preco),
            preco_atual: atual.get(k)?.preco ?? null,
            preco_visto_em: atual.get(k)?.em ?? null,
          }
          : {};
        return { ...o, menor_grupo: menor.get(k) ?? null, ...extra };
      });

      // modelos de mensagem e quando cada um foi usado pela última vez
      const { data: modelos } = await db.from("modelos").select("*").order("nome");
      const { data: usos } = await db.from("postagens").select("modelo_id, postada_em")
        .not("modelo_id", "is", null).gte("postada_em", new Date(Date.now() - 60 * 86400000).toISOString());
      const ultimoUso: Record<string, string> = {};
      for (const u of usos ?? []) {
        if (!ultimoUso[u.modelo_id] || u.postada_em > ultimoUso[u.modelo_id]) ultimoUso[u.modelo_id] = u.postada_em;
      }
      const lojas = {
        shopee: !!(SHOPEE_ID && SHOPEE_SECRET),
        ml_app: !!(ML_ID && ML_SECRET),
        ml_conectado: !!(await lerConfig("ml_tokens")),
        ml_parametros: await lerConfig("ml_parametros"),
        ml_volta: ML_VOLTA,
      };
      const { data: favoritos } = await db.from("favoritos").select("*").order("adicionado_em", { ascending: false });
      const { data: bloqueadas } = await db.from("bloqueadas").select("palavra").order("palavra");
      const { data: removidos } = await db.from("removidos").select("*").order("removido_em", { ascending: false }).limit(200);
      return resposta({
        ofertas, palavras, ajustes, lojas, favoritos, removidos: removidos ?? [], bloqueadas: (bloqueadas ?? []).map((b: any) => b.palavra),
        modelos: (modelos ?? []).map((m: any) => ({ ...m, usado_em: ultimoUso[m.id] ?? null })),
      });
    }

    if (acao === "ml_conectar") {
      if (!ML_ID || !ML_SECRET) throw new Error("Faltam os segredos ML_CLIENT_ID e ML_CLIENT_SECRET no Supabase.");
      const u = new URL("https://auth.mercadolivre.com.br/authorization");
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", ML_ID);
      u.searchParams.set("redirect_uri", ML_VOLTA);
      u.searchParams.set("state", await sha256("ml:" + SENHA));
      return resposta({ url: u.toString() });
    }

    if (acao === "ml_desconectar") {
      await gravarConfig("ml_tokens", null);
      return resposta({ ok: true });
    }

    if (acao === "ml_codigo") {
      const link = String(corpo.link ?? "").trim();
      if (!link) { await gravarConfig("ml_parametros", null); return resposta({ ok: true, parametros: null }); }
      if (!link.startsWith("http")) throw new Error("Cole um link que comece com http");
      const parametros = await descobrirParametrosML(link);
      if (!parametros) {
        throw new Error("Não achei seu código de afiliada nesse link. Sem problema: o robô vai pedir para você colar o link de cada oferta.");
      }
      await gravarConfig("ml_parametros", parametros);
      return resposta({ ok: true, parametros });
    }

    if (acao === "marcar") {
      const status = ["nova", "postada", "ignorada"].includes(corpo.status) ? corpo.status : "postada";
      const { data: o } = await db.from("ofertas").select("loja, item_id, preco, status").eq("id", corpo.id).maybeSingle();
      if (!o) throw new Error("Oferta não encontrada");
      if (status === "postada") {
        await db.from("postagens").insert({
          loja: o.loja, item_id: o.item_id, preco: o.preco, modelo_id: num(corpo.modelo_id) || null,
        });
      } else if (o.status === "postada") {
        // desfez a postagem: apaga o registro mais recente dela
        const { data: ultima } = await db.from("postagens").select("id")
          .eq("loja", o.loja).eq("item_id", o.item_id).order("postada_em", { ascending: false }).limit(1).maybeSingle();
        if (ultima) await db.from("postagens").delete().eq("id", ultima.id);
      }
      const { error } = await db.from("ofertas").update({
        status,
        postada_em: status === "postada" ? new Date().toISOString() : null,
      }).eq("id", corpo.id);
      if (error) throw error;
      return resposta({ ok: true });
    }

    if (acao === "link") {
      const link = String(corpo.link ?? "").trim();
      if (!link.startsWith("http")) throw new Error("Cole um link que comece com http");
      const { error } = await db.from("ofertas").update({ link, precisa_link: false }).eq("id", corpo.id);
      if (error) throw error;
      return resposta({ ok: true });
    }

    if (acao === "manual") {
      const o = corpo.oferta ?? {};
      let link = String(o.link ?? "").trim();
      if (!link.startsWith("http")) throw new Error("Cole um link que comece com http");
      if (/shopee\.com\.br/.test(link) && SHOPEE_ID) link = (await linkAfiliadoShopee(link)) || link;
      const preco = num(o.preco), antigo = num(o.preco_antigo) || null;
      const desconto = antigo && antigo > preco ? Math.round((1 - preco / antigo) * 100) : 0;
      const { error } = await db.from("ofertas").upsert({
        loja: String(o.loja || "outra").slice(0, 30),
        item_id: "manual-" + link,
        nome: String(o.nome ?? "").slice(0, 200) || "Oferta",
        preco, preco_antigo: antigo, desconto,
        foto: o.foto || null,
        link, precisa_link: false, palavra: "manual", status: "nova",
        encontrada_em: new Date().toISOString(), textos: limparTextos(o.textos),
      }, { onConflict: "loja,item_id" });
      if (error) throw error;
      return resposta({ ok: true, link });
    }

    if (acao === "modelo") {
      const m = corpo.modelo ?? {};
      if (corpo.apagar) {
        await db.from("modelos").delete().eq("id", num(m.id));
        return resposta({ ok: true });
      }
      const linha = {
        nome: String(m.nome ?? "").trim().slice(0, 80),
        palavras: String(m.palavras ?? "").trim().toLowerCase(),
        texto: String(m.texto ?? "").trim(),
        ativo: m.ativo !== false,
      };
      if (!linha.nome || !linha.texto) throw new Error("O modelo precisa de nome e texto");
      const { error } = m.id
        ? await db.from("modelos").update(linha).eq("id", num(m.id))
        : await db.from("modelos").insert(linha);
      if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "Já existe um modelo com esse nome" : error.message);
      return resposta({ ok: true });
    }

    // Busca a foto do produto para o celular poder mandar junto no WhatsApp
    if (acao === "foto") {
      const u = new URL(String(corpo.url ?? ""));
      if (u.protocol !== "https:") throw new Error("Foto inválida");
      const r = await fetch(u);
      const tipo = r.headers.get("content-type") ?? "";
      if (!r.ok || !tipo.startsWith("image/")) throw new Error("Não consegui baixar a foto");
      const bytes = await r.arrayBuffer();
      if (bytes.byteLength > 5_000_000) throw new Error("Foto grande demais");
      return new Response(bytes, { headers: { ...CORS, "Content-Type": tipo } });
    }

    // seu texto inicial e as variações dele, para um favorito
    if (acao === "favorito_textos") {
      const { error } = await db.from("favoritos").update({ textos: limparTextos(corpo.textos) }).eq("id", num(corpo.id));
      if (error) throw error;
      return resposta({ ok: true });
    }

    // remove um produto da fila para sempre (o robô nunca mais traz)
    if (acao === "remover") {
      const { data: o } = await db.from("ofertas").select("loja, item_id, nome").eq("id", num(corpo.id)).maybeSingle();
      if (!o) throw new Error("Oferta não encontrada");
      await db.from("removidos").upsert({ loja: o.loja, item_id: o.item_id, nome: o.nome }, { onConflict: "loja,item_id" });
      await db.from("ofertas").update({ status: "ignorada" }).eq("loja", o.loja).eq("item_id", o.item_id);
      await db.from("favoritos").update({ ativo: false }).eq("loja", o.loja).eq("item_id", o.item_id);
      return resposta({ ok: true });
    }

    // traz de volta um produto removido
    if (acao === "desremover") {
      const loja = String(corpo.loja ?? ""), item = String(corpo.item_id ?? "");
      await db.from("removidos").delete().eq("loja", loja).eq("item_id", item);
      await db.from("favoritos").update({ ativo: true }).eq("loja", loja).eq("item_id", item);
      return resposta({ ok: true });
    }

    // suas observações sobre um favorito (uma opinião por linha)
    if (acao === "favorito_obs") {
      const obs = String(corpo.obs ?? "").trim().slice(0, 2000);
      const { error } = await db.from("favoritos").update({ obs: obs || null }).eq("id", num(corpo.id));
      if (error) throw new Error(/obs/.test(error.message) ? "Falta rodar a atualização do banco (observações)." : error.message);
      return resposta({ ok: true });
    }

    // busca um favorito agora e coloca na fila, mesmo que tenha sido postado há pouco
    if (acao === "favorito_agora") {
      const { data: f } = await db.from("favoritos").select("*").eq("id", num(corpo.id)).maybeSingle();
      if (!f) throw new Error("Favorito não encontrado");
      let p: Produto | null = null;
      if (f.loja === "shopee") {
        if (!SHOPEE_ID || !SHOPEE_SECRET) throw new Error("A Shopee ainda não está conectada.");
        p = await comPaciencia(() => produtoShopeePorId(f.shop_id, f.item_id), Date.now() + 25000);
      } else if (f.loja === "mercadolivre") {
        const token = await tokenML();
        if (!token) throw new Error("O Mercado Livre ainda não está conectado.");
        p = (await produtosMLPorId([f.item_id], token, await lerConfig("ml_parametros")))[0] ?? null;
      }
      if (!p) throw new Error("A loja não encontrou esse produto agora. Pode ter saído do ar ou esgotado.");
      await processar([p], "favorito", await lerAjustes(), true);
      const agora = new Date().toISOString();
      const { data: o } = await db.from("ofertas").select("*").eq("loja", p.loja).eq("item_id", p.item_id).maybeSingle();
      if (!o) {
        await db.from("ofertas").insert({ ...p, palavra: "favorito", status: "nova", encontrada_em: agora });
      } else if (o.status !== "nova") {
        await db.from("ofertas").update({
          status: "nova", palavra: "favorito", encontrada_em: agora, postada_em: null,
          preco: p.preco, preco_antigo: p.preco_antigo, preco_max: p.preco_max, desconto: p.desconto, foto: p.foto,
          // link novo da loja, a não ser que seja um link que você colou à mão no Mercado Livre
          ...(!p.precisa_link || o.precisa_link ? { link: p.link, precisa_link: p.precisa_link } : {}),
        }).eq("id", o.id);
      }
      const { data: pronta } = await db.from("ofertas").select("*").eq("loja", p.loja).eq("item_id", p.item_id).maybeSingle();
      return resposta({ ok: true, oferta: pronta });
    }

    if (acao === "favorito") {
      if (corpo.apagar) {
        await db.from("favoritos").delete().eq("id", num(corpo.id));
        return resposta({ ok: true });
      }
      const link = String(corpo.link ?? "").trim();
      const achado = lerLinkProduto(link);
      if (!achado) throw new Error("Não reconheci esse link. Cole o link de um produto da Shopee ou do Mercado Livre.");
      const { error } = await db.from("favoritos").upsert({
        ...achado, nome: String(corpo.nome ?? "").trim().slice(0, 120) || null, link_original: link, ativo: true,
      }, { onConflict: "loja,item_id" });
      if (error) throw error;
      return resposta({ ok: true, loja: achado.loja });
    }

    if (acao === "bloqueio") {
      const p = String(corpo.palavra ?? "").trim().toLowerCase();
      if (!p) throw new Error("Palavra vazia");
      if (corpo.apagar) await db.from("bloqueadas").delete().eq("palavra", p);
      else {
        await db.from("bloqueadas").upsert({ palavra: p });
        // tira da fila o que já tinha entrado com essa palavra
        const { data: fila } = await db.from("ofertas").select("id, nome").eq("status", "nova");
        const fora = (fila ?? []).filter((o: any) => semAcento(o.nome).includes(semAcento(p))).map((o: any) => o.id);
        if (fora.length) await db.from("ofertas").update({ status: "ignorada" }).in("id", fora);
      }
      return resposta({ ok: true });
    }

    if (acao === "palavra") {
      const p = String(corpo.palavra ?? "").trim().toLowerCase();
      if (!p) throw new Error("Palavra vazia");
      if (corpo.apagar) await db.from("palavras").delete().eq("palavra", p);
      else await db.from("palavras").upsert({ palavra: p, ativa: corpo.ativa ?? true });
      return resposta({ ok: true });
    }

    if (acao === "ajuste") {
      await db.from("ajustes").upsert({ chave: String(corpo.chave), valor: String(num(corpo.valor)) });
      return resposta({ ok: true });
    }

    return resposta({ erro: "Ação desconhecida" }, 400);
  } catch (err) {
    return resposta({ erro: (err as Error).message ?? String(err) }, 500);
  }
});
