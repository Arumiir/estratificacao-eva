export type ValorMatriz = { qtd: number; padrao: string; versao: number };
export type CaixaProduto = { numero: string; pares: string };
export type PesoCor = { numero: string; kg: string };
export type CorProduto = { nome: string; pesos: PesoCor[] };
export type ProdutoCatalogo = { id: string; codigo: string; nome: string; em: number; valores: ValorMatriz[]; caixas: CaixaProduto[]; cores: CorProduto[] };
export type LigacaoProduto = { machine: string; produtoId: string; em: number };
export type CatalogoSync = {
  v: 1;
  salvoEm: number;
  produtos: ProdutoCatalogo[];
  apagados: { id: string; em: number }[];
  ligacoes: LigacaoProduto[];
};

const CHAVE = "eva-catalogo-produtos";

function texto(value: unknown) {
  return typeof value === "string" ? value : "";
}

function emDe(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function lerValores(bruto: unknown): ValorMatriz[] {
  if (!Array.isArray(bruto)) return [];
  const vistas = new Set<string>();
  return bruto.flatMap((linha) => {
    if (!linha || typeof linha !== "object") return [];
    const qtd = Math.round(Number((linha as { qtd?: unknown }).qtd));
    const padrao = String((linha as { padrao?: unknown }).padrao || "").replace(",", ".");
    if (!(qtd > 0) || !padrao) return [];
    let versao = Math.round(Number((linha as { versao?: unknown }).versao));
    if (!(versao > 0)) versao = 1;
    while (vistas.has(`${qtd}:${versao}`)) versao += 1;
    vistas.add(`${qtd}:${versao}`);
    return [{ qtd, padrao, versao }];
  }).sort((a, b) => a.qtd - b.qtd || a.versao - b.versao);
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

function lerCores(bruto: unknown): CorProduto[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.flatMap((linha) => {
    if (!linha || typeof linha !== "object") return [];
    const nome = texto((linha as { nome?: unknown }).nome).trim().slice(0, 32);
    if (!nome) return [];
    const pesosBrutos = (linha as { pesos?: unknown }).pesos;
    const pesos = Array.isArray(pesosBrutos)
      ? pesosBrutos.flatMap((peso) => {
          if (!peso || typeof peso !== "object") return [];
          const numero = String((peso as { numero?: unknown }).numero || "");
          const kg = String((peso as { kg?: unknown }).kg || "").replace(",", ".").replace(/[^\d.]/g, "");
          return numero && kg ? [{ numero, kg }] : [];
        })
      : [];
    return [{ nome, pesos }];
  });
}

function lerProduto(value: unknown): ProdutoCatalogo | null {
  if (!value || typeof value !== "object") return null;
  const item = value as { id?: unknown; codigo?: unknown; nome?: unknown; em?: unknown; valores?: unknown; caixas?: unknown; cores?: unknown };
  const id = texto(item.id);
  const codigo = texto(item.codigo).trim();
  if (!id || !codigo) return null;
  return { id, codigo, nome: texto(item.nome).trim().slice(0, 40), em: emDe(item.em), valores: lerValores(item.valores), caixas: lerCaixas(item.caixas), cores: lerCores(item.cores) };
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
  return { v: 1, salvoEm: 0, produtos: [], apagados: [], ligacoes: [] };
}

export function lerCatalogo(value: unknown): CatalogoSync | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    const produtos = value.flatMap((item) => {
      const lido = lerProduto(item);
      return lido ? [lido] : [];
    });
    return produtos.length ? { v: 1, salvoEm: 0, produtos, apagados: [], ligacoes: [] } : null;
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
    ligacoes: lerLigacoes((item as { ligacoes?: unknown }).ligacoes),
  };
}

function lerLigacoes(value: unknown): LigacaoProduto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const machine = texto((item as { machine?: unknown }).machine);
    const produtoId = texto((item as { produtoId?: unknown }).produtoId);
    if (!machine || !produtoId) return [];
    return [{ machine, produtoId, em: emDe((item as { em?: unknown }).em) }];
  });
}

export function assinaturaCatalogo(catalogo: CatalogoSync) {
  const produtos = [...catalogo.produtos].sort((a, b) => a.id.localeCompare(b.id));
  const apagados = [...catalogo.apagados].sort((a, b) => a.id.localeCompare(b.id));
  const ligacoes = [...(catalogo.ligacoes ?? [])].sort((a, b) => a.machine.localeCompare(b.machine));
  return JSON.stringify({ produtos, apagados, ligacoes });
}

function juntarApagados(esquerda: CatalogoSync["apagados"], direita: CatalogoSync["apagados"]) {
  const mapa = new Map<string, number>();
  for (const item of [...esquerda, ...direita]) mapa.set(item.id, Math.max(mapa.get(item.id) ?? 0, item.em));
  return [...mapa.entries()].map(([id, em]) => ({ id, em }));
}

function juntarLigacoes(esquerda: LigacaoProduto[], direita: LigacaoProduto[]) {
  const mapa = new Map<string, LigacaoProduto>();
  for (const item of [...esquerda, ...direita]) {
    const outro = mapa.get(item.machine);
    if (!outro || item.em >= outro.em) mapa.set(item.machine, item);
  }
  return [...mapa.values()];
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
  const vivos = new Set(produtos.map((item) => item.id));
  const ligacoes = juntarLigacoes(esquerda.ligacoes ?? [], direita.ligacoes ?? []).filter((item) => vivos.has(item.produtoId));
  return {
    v: 1,
    salvoEm: Math.max(esquerda.salvoEm, direita.salvoEm, ...produtos.map((item) => item.em), ...apagados.map((item) => item.em), ...ligacoes.map((item) => item.em)),
    produtos,
    apagados,
    ligacoes,
  };
}

export function rotuloProduto(produto: { codigo: string; nome?: string }) {
  const nome = produto.nome?.trim();
  return nome ? `${produto.codigo} · ${nome}` : produto.codigo;
}

export function produtosCrescentes<T extends { codigo: string; nome?: string }>(lista: T[]) {
  return [...lista].sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR", { numeric: true }) || (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
}

export function espelharCompartilhados(lista: ProdutoCatalogo[]): ProdutoCatalogo[] {
  const grupos = new Map<string, ProdutoCatalogo[]>();
  for (const item of lista) {
    const codigo = item.codigo.trim();
    if (!codigo) continue;
    const grupo = grupos.get(codigo) ?? [];
    grupo.push(item);
    grupos.set(codigo, grupo);
  }
  const caixasDe = new Map<string, CaixaProduto[]>();
  const coresDe = new Map<string, CorProduto[]>();
  const emDeGrupo = new Map<string, number>();
  for (const [codigo, grupo] of grupos) {
    if (grupo.length < 2) continue;
    const comCaixa = [...grupo].filter((item) => item.caixas.length > 0).sort((a, b) => b.em - a.em)[0];
    const comCor = [...grupo].filter((item) => item.cores.length > 0).sort((a, b) => b.em - a.em)[0];
    if (comCaixa) caixasDe.set(codigo, comCaixa.caixas);
    if (comCor) coresDe.set(codigo, comCor.cores);
    emDeGrupo.set(codigo, Math.max(comCaixa?.em ?? 0, comCor?.em ?? 0));
  }
  let mudou = false;
  const proxima = lista.map((item) => {
    const codigo = item.codigo.trim();
    const caixas = caixasDe.get(codigo);
    const cores = coresDe.get(codigo);
    if (!caixas && !cores) return item;
    const proxCaixas = caixas ?? item.caixas;
    const proxCores = cores ?? item.cores;
    if (JSON.stringify(proxCaixas) === JSON.stringify(item.caixas) && JSON.stringify(proxCores) === JSON.stringify(item.cores)) return item;
    mudou = true;
    return { ...item, caixas: proxCaixas, cores: proxCores, em: Math.max(item.em, emDeGrupo.get(codigo) ?? item.em) };
  });
  return mudou ? proxima : lista;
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

export function definirProdutoDaMaquina(catalogo: CatalogoSync, machine: string, produtoId: string): CatalogoSync {
  const agora = Date.now();
  const ligacoes = [
    ...(catalogo.ligacoes ?? []).filter((item) => item.machine !== machine),
    { machine, produtoId, em: agora },
  ];
  return { ...catalogo, ligacoes, salvoEm: agora };
}

export function salvarCatalogoLocal(catalogo: CatalogoSync) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(catalogo));
  } catch {
    /* o aparelho segue com o que está na memória */
  }
}
