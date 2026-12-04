export type ValorMatriz = { qtd: number; padrao: string };
export type CaixaProduto = { numero: string; pares: string };
export type ProdutoCatalogo = { id: string; codigo: string; em: number; valores: ValorMatriz[]; caixas: CaixaProduto[] };
export type CatalogoSync = { v: 1; salvoEm: number; produtos: ProdutoCatalogo[]; apagados: { id: string; em: number }[] };

const CHAVE = "eva-catalogo-produtos";

function texto(value: unknown) {
  return typeof value === "string" ? value : "";
}

function emDe(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function lerValores(bruto: unknown): ValorMatriz[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.flatMap((linha) => {
    if (!linha || typeof linha !== "object") return [];
    const qtd = Math.round(Number((linha as { qtd?: unknown }).qtd));
    const padrao = String((linha as { padrao?: unknown }).padrao || "").replace(",", ".");
    return qtd > 0 && padrao ? [{ qtd, padrao }] : [];
  }).sort((a, b) => a.qtd - b.qtd);
}

function lerCaixas(bruto: unknown): CaixaProduto[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.flatMap((linha) => {
    if (!linha || typeof linha !== "object") return [];
    const numero = String((linha as { numero?: unknown }).numero || "");
    const pares = String((linha as { pares?: unknown }).pares || "").replace(/\D/g, "");
    return numero && pares ? [{ numero, pares }] : [];
  });
}

function lerProduto(value: unknown): ProdutoCatalogo | null {
  if (!value || typeof value !== "object") return null;
  const item = value as { id?: unknown; codigo?: unknown; em?: unknown; valores?: unknown; caixas?: unknown };
  const id = texto(item.id);
  const codigo = texto(item.codigo).trim();
  if (!id || !codigo) return null;
  return { id, codigo, em: emDe(item.em), valores: lerValores(item.valores), caixas: lerCaixas(item.caixas) };
}

function lerApagados(value: unknown): CatalogoSync["apagados"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const id = texto((item as { id?: unknown }).id);
    if (!id) return [];
    return [{ id, em: emDe((item as { em?: unknown }).em) }];
  });
}

export function catalogoVazio(): CatalogoSync {
  return { v: 1, salvoEm: 0, produtos: [], apagados: [] };
}

export function lerCatalogo(value: unknown): CatalogoSync | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    const produtos = value.flatMap((item) => {
      const lido = lerProduto(item);
      return lido ? [lido] : [];
    });
    return produtos.length ? { v: 1, salvoEm: 0, produtos, apagados: [] } : null;
  }
  if (typeof value !== "object") return null;
  const item = value as { produtos?: unknown; apagados?: unknown; salvoEm?: unknown };
  const lista = Array.isArray(item.produtos) ? item.produtos : [];
  return {
    v: 1,
    salvoEm: emDe(item.salvoEm),
    produtos: lista.flatMap((produto) => {
      const lido = lerProduto(produto);
      return lido ? [lido] : [];
    }),
    apagados: lerApagados(item.apagados),
  };
}

export function assinaturaCatalogo(catalogo: CatalogoSync) {
  const produtos = [...catalogo.produtos].sort((a, b) => a.id.localeCompare(b.id));
  const apagados = [...catalogo.apagados].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({ produtos, apagados });
}

function juntarApagados(esquerda: CatalogoSync["apagados"], direita: CatalogoSync["apagados"]) {
  const mapa = new Map<string, number>();
  for (const item of [...esquerda, ...direita]) mapa.set(item.id, Math.max(mapa.get(item.id) ?? 0, item.em));
  return [...mapa.entries()].map(([id, em]) => ({ id, em }));
}

export function juntarCatalogo(esquerda: CatalogoSync | null, direita: CatalogoSync | null): CatalogoSync {
  if (!esquerda) return direita ?? catalogoVazio();
  if (!direita) return esquerda;
  const apagados = juntarApagados(esquerda.apagados, direita.apagados);
  const tumulo = new Map(apagados.map((item) => [item.id, item.em]));
  const mapa = new Map<string, ProdutoCatalogo>();
  for (const item of [...esquerda.produtos, ...direita.produtos]) {
    const outro = mapa.get(item.id);
    if (!outro || item.em >= outro.em) mapa.set(item.id, item);
  }
  const produtos = [...mapa.values()].filter((item) => (tumulo.get(item.id) ?? 0) < item.em);
  return {
    v: 1,
    salvoEm: Math.max(esquerda.salvoEm, direita.salvoEm, ...produtos.map((item) => item.em), ...apagados.map((item) => item.em)),
    produtos,
    apagados,
  };
}

export function lerCatalogoLocal(): CatalogoSync {
  if (typeof localStorage === "undefined") return catalogoVazio();
  try {
    const lido = lerCatalogo(JSON.parse(localStorage.getItem(CHAVE) || "null")) ?? catalogoVazio();
    const agora = Date.now();
    let carimbo = false;
    const produtos = lido.produtos.map((item) => {
      if (item.em > 0) return item;
      carimbo = true;
      return { ...item, em: agora };
    });
    const catalogo = carimbo ? { ...lido, salvoEm: agora, produtos } : lido;
    if (carimbo) salvarCatalogoLocal(catalogo);
    return catalogo;
  } catch {
    return catalogoVazio();
  }
}

export function salvarCatalogoLocal(catalogo: CatalogoSync) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(catalogo));
  } catch {
    /* o aparelho segue com o que está na memória */
  }
}
