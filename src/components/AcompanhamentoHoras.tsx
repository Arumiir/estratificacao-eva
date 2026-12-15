import { useEffect, useRef, useState } from "react";
import { Plus, Pencil, Trash2, ChevronDown, Settings } from "lucide-react";
import { NUMEROS_MATRIZ, diaDasHoras, formatDateBR, maquinasDoFiltro, numeroLimpo, type MachineId, type Turno } from "@/lib/perdas";
import { assinaturaCatalogo, juntarCatalogo, lerCatalogoLocal, rotuloProduto, salvarCatalogoLocal, type CaixaProduto, type CatalogoSync, type CorProduto, type ProdutoCatalogo, type ValorMatriz } from "@/lib/catalogo-sync";
import { horasVazias, idHoras, juntarHoras, lerHorasLocal, salvarHorasLocal, type HorasDia } from "@/lib/horas-sync";
import { CampoNumero } from "@/components/teclado";
import { ListaSelect } from "@/components/lista-select";
import { calcNumber, calcProgram, formatHours } from "@/lib/horas-calculo";

export { formatHours };

type Destino = "saldo" | "baixada";
type Caixa = { destino: Destino | null; date?: string; turno?: Turno; em?: number };

type Numero = {
  id: string;
  numero: string;
  padrao: string;
  totalPares: string;
  paresCheia: string;
  marcadas: boolean[];
  caixas?: (Caixa | Destino | null)[];
  modoSaldo?: boolean;
  ferra?: string;
  em?: number;
};

type Programa = {
  id: string;
  nome: string;
  documento: string;
  cor: string;
  ordem: number;
  saldoAntes: boolean;
  padraoBase?: string;
  produtoId?: string;
  numeros: Numero[];
  em?: number;
};

type Maquina = {
  id: string;
  nome: string;
  saldo: number;
  programas: Programa[];
  obs: string;
  obsEm: number;
};

type Data = {
  date?: string;
  maquinas: Maquina[];
  apagados?: { id: string; em: number }[];
};

function IconeInjetora({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.2 3.5h3.4l1.5 4.6H3.7L5.2 3.5Z" />
      <rect x="2.2" y="8.4" width="11.2" height="4.8" rx="1.2" />
      <path d="M13.4 10.8h1.8" />
      <rect x="15.6" y="7.1" width="6.2" height="7.6" rx="0.9" />
      <path d="M18.7 7.1v7.6" />
      <path d="M2.2 18.6h19.6" />
    </svg>
  );
}

function parseNum(s: string): number {
  return s ? parseFloat(String(s).replace(",", ".")) || 0 : 0;
}

function faixaDoNumero(numero: Numero) {
  const partes: string[] = [];
  const pares = Math.round(parseNum(numero.paresCheia));
  if (pares > 0) partes.push(`${pares}p`);
  const padrao = numero.padrao?.trim();
  if (padrao) partes.push(`padrão ${padrao.replace(".", ",")}`);
  const matrizes = Math.round(parseNum(numero.ferra || ""));
  if (matrizes > 0) partes.push(`${matrizes} mat`);
  return partes;
}

function moldesDe(numero: { ferra?: string }): number {
  const valor = parseNum(numero.ferra || "1");
  return valor > 0 ? valor : 1;
}

function textoPadrao(valor: number): string {
  const arred = Math.round(valor * 100) / 100;
  return Number.isFinite(arred) && arred > 0 ? String(arred) : "";
}

function comPadrao<T extends Programa>(programa: T): T {
  const base = parseNum(programa.padraoBase || "");
  if (!(base > 0) || programa.numeros.length === 0) return programa;
  const soma = programa.numeros.reduce((total, numero) => total + moldesDe(numero), 0);
  if (!(soma > 0)) return programa;
  return {
    ...programa,
    numeros: programa.numeros.map((numero) => ({
      ...numero,
      ferra: String(moldesDe(numero)),
      padrao: textoPadrao((base * moldesDe(numero)) / soma),
    })),
  };
}

function lerCaixa(bruto: Caixa | Destino | null | undefined, marcada = false): Caixa | null {
  if (bruto === "saldo" || bruto === "baixada") return { destino: bruto };
  if (bruto && typeof bruto === "object" && (bruto.destino === "saldo" || bruto.destino === "baixada" || bruto.destino === null)) return bruto;
  return marcada ? { destino: "baixada" } : null;
}

function destinoCaixa(num: Numero, index: number): Destino | null {
  return lerCaixa(num.caixas?.[index], !num.caixas && Boolean(num.marcadas?.[index]))?.destino ?? null;
}

function caixaDeOutroTurno(num: Numero, index: number, turno: Turno, date: string, permanente: boolean) {
  if (permanente) return false;
  const caixa = lerCaixa(num.caixas?.[index], !num.caixas && Boolean(num.marcadas?.[index]));
  return caixa?.destino === "baixada" && Boolean(caixa.turno && caixa.date) && (caixa.turno !== turno || caixa.date !== date);
}

function caixasDeSaldo(totalPares: string, paresCheia: string): Caixa[] {
  const total = parseNum(totalPares);
  const cheia = parseNum(paresCheia);
  const qtd = cheia > 0 ? Math.floor(total / cheia) + (total % cheia > 0 ? 1 : 0) : 0;
  return Array.from({ length: qtd }, () => ({ destino: "saldo" as const, em: Date.now() }));
}

function numeroSaldo(numero: Numero) {
  const caixas = caixasDeSaldo(numero.totalPares, numero.paresCheia);
  return { caixas, marcadas: caixas.map(() => true), modoSaldo: true as const };
}

function caixasDe(num: Numero): (Caixa | null)[] {
  const total = calcNumber(num).totalCaixas;
  if (!num.caixas) {
    return Array.from({ length: total }, (_, index) => (num.marcadas?.[index] ? { destino: "baixada" } : null));
  }
  const lista = num.caixas.slice(0, total).map((item) => lerCaixa(item));
  while (lista.length < total) lista.push(null);
  return lista;
}

function totaisMaquina(m: Maquina) {
  let hb = 0;
  let sd = 0;
  let maxRest = 0;
  let atrasado: { numero: string; restante: number } | null = null;
  for (const p of m.programas || []) {
    const c = calcProgram(p);
    hb += c.produzidas;
    sd += c.saldo;
    if (c.atrasado && c.atrasado.restante > maxRest) {
      maxRest = c.atrasado.restante;
      atrasado = c.atrasado;
    }
  }
  return { hb, sd, atrasado };
}

export function lerHorasTurno(date: string, turno: Turno): Record<string, { hb: number; sd: number; obs: string; producao: number }> {
  const guardado = lerHorasLocal();
  if (!guardado) return {};
  const mapa: Record<string, { hb: number; sd: number; obs: string; producao: number }> = {};
  for (const maquina of guardado.maquinas) {
    let hb = 0;
    let sd = 0;
    let producao = 0;
    for (const programa of maquina.programas) {
      const numeros = programa.numeros.map((numero) => ({
        ...numero,
        marcadas: numero.caixas.map((caixa) => Boolean(caixa?.destino)),
      }));
      const conta = calcProgram({ ...programa, numeros }, (caixa) => {
        if (!caixa?.destino) return false;
        if (caixa.date && caixa.date !== date) return false;
        if (caixa.turno && caixa.turno !== turno) return false;
        return true;
      });
      hb += conta.produzidas;
      sd += conta.saldo;
      for (const numero of numeros) {
        const caixas = caixasDe(numero);
        const contaNumero = calcNumber(numero);
        for (let i = 0; i < contaNumero.totalCaixas; i += 1) {
          const caixa = caixas[i];
          if (caixa?.destino !== "baixada") continue;
          if (caixa.date && caixa.date !== date) continue;
          if (caixa.turno && caixa.turno !== turno) continue;
          producao += i < contaNumero.qtdCheias ? contaNumero.paresCheia : contaNumero.ultima;
        }
      }
    }
    const nome = idHoras(maquina.id);
    if (!nome) continue;
    if (hb > 0 || sd > 0 || producao > 0 || (guardado.date === date && maquina.obs.trim())) {
      mapa[nome] = { hb, sd, obs: guardado.date === date ? maquina.obs : "", producao: Math.round(producao) };
    }
  }
  return mapa;
}

function unirProgramas(lista: Programa[]) {
  const mapa = new Map<string, Programa>();
  for (const programa of lista) {
    const antigo = mapa.get(programa.id);
    if (!antigo || (programa.em ?? 0) >= (antigo.em ?? 0)) mapa.set(programa.id, programa);
  }
  return [...mapa.values()];
}

function initMaquinas(data: Data): Data {
  const mapa = new Map<string, Maquina>();
  for (const maquina of data.maquinas ?? []) {
    const id = idHoras(maquina.id);
    if (!id) continue;
    const anterior = mapa.get(id);
    mapa.set(id, {
      ...maquina,
      id,
      nome: id,
      obs: (maquina.obsEm ?? 0) >= (anterior?.obsEm ?? 0) ? maquina.obs ?? "" : anterior?.obs ?? "",
      obsEm: Math.max(maquina.obsEm ?? 0, anterior?.obsEm ?? 0),
      programas: unirProgramas([...(anterior?.programas ?? []), ...(maquina.programas ?? [])]),
    });
  }
  return { ...data, maquinas: [...mapa.values()] };
}

function dadosDe(dia: HorasDia): Data {
  return initMaquinas({
    date: dia.date,
    apagados: dia.apagados,
    maquinas: dia.maquinas.map((maquina) => ({
      id: idHoras(maquina.id) ?? maquina.id,
      nome: idHoras(maquina.id) ?? maquina.id,
      saldo: 0,
      obs: maquina.obs,
      obsEm: maquina.obsEm,
      programas: maquina.programas.map((programa) => ({
        id: programa.id,
        nome: programa.nome,
        documento: programa.documento,
        cor: programa.cor,
        ordem: programa.ordem,
        saldoAntes: programa.saldoAntes,
        padraoBase: programa.padraoBase,
        produtoId: programa.produtoId,
        em: programa.em,
        numeros: programa.numeros.map((numero) => ({
          id: numero.id,
          numero: numero.numero,
          padrao: numero.padrao,
          totalPares: numero.totalPares,
          paresCheia: numero.paresCheia,
          modoSaldo: numero.modoSaldo,
          ferra: numero.ferra,
          em: numero.em,
          marcadas: numero.caixas.map((caixa) => Boolean(caixa.destino)),
          caixas: numero.caixas.map((caixa) => ({ destino: caixa.destino, date: caixa.date, turno: caixa.turno, em: caixa.em })),
        })),
      })),
    })),
  });
}

function paraDia(origem: Data): HorasDia {
  const base = horasVazias(origem.date || diaDasHoras());
  const ids = new Set<string>(base.maquinas.map((maquina) => maquina.id));
  for (const maquina of origem.maquinas) {
    const id = idHoras(maquina.id);
    if (id) ids.add(id);
  }
  let em = 0;
  const maquinas = [...ids].map((id) => {
    const local = origem.maquinas.find((item) => idHoras(item.id) === id);
    return {
      id,
      obs: local?.obs ?? "",
      obsEm: local?.obsEm ?? 0,
      programas: (local?.programas ?? []).map((programa) => {
        em = Math.max(em, programa.em ?? 0);
        return {
          id: programa.id,
          nome: programa.nome,
          documento: programa.documento,
          cor: programa.cor,
          ordem: programa.ordem,
          saldoAntes: programa.saldoAntes,
          padraoBase: programa.padraoBase || "",
          produtoId: programa.produtoId || "",
          em: programa.em ?? 0,
          numeros: (programa.numeros ?? []).map((numero) => {
            em = Math.max(em, numero.em ?? 0);
            return {
              id: numero.id,
              numero: numero.numero,
              padrao: numero.padrao,
              totalPares: numero.totalPares,
              paresCheia: numero.paresCheia,
              modoSaldo: Boolean(numero.modoSaldo),
              ferra: numero.ferra || "",
              em: numero.em ?? 0,
              caixas: caixasDe(numero).map((caixa) => {
                em = Math.max(em, caixa?.em ?? 0);
                return { destino: caixa?.destino ?? null, date: caixa?.date, turno: caixa?.turno, em: caixa?.em ?? 0 };
              }),
            };
          }),
        };
      }),
    };
  });
  for (const apagado of origem.apagados ?? []) em = Math.max(em, apagado.em);
  return { date: base.date, em, maquinas, apagados: origem.apagados ?? [] };
}

function carimbar(antes: Data, depois: Data, date = diaDasHoras()): Data {
  const now = Date.now();
  const apagados = [...(depois.apagados ?? antes.apagados ?? [])];
  const maquinas = depois.maquinas.map((maquina) => {
    const velha = antes.maquinas.find((item) => item.id === maquina.id);
    const idsNovos = new Set((maquina.programas ?? []).map((programa) => programa.id));
    for (const programa of velha?.programas ?? []) {
      if (!idsNovos.has(programa.id)) apagados.push({ id: programa.id, em: now });
    }
    return {
      ...maquina,
      obsEm: (velha?.obs ?? "") !== (maquina.obs ?? "") ? now : maquina.obsEm ?? velha?.obsEm ?? 0,
      programas: (maquina.programas ?? []).map((programa) => {
        const antiga = velha?.programas.find((item) => item.id === programa.id);
        const estrutura =
          !antiga || antiga.nome !== programa.nome || antiga.documento !== programa.documento || antiga.cor !== programa.cor || antiga.ordem !== programa.ordem || antiga.saldoAntes !== programa.saldoAntes || (antiga.padraoBase || "") !== (programa.padraoBase || "") || (antiga.produtoId || "") !== (programa.produtoId || "") || antiga.numeros.length !== programa.numeros.length;
        return {
          ...programa,
          em: estrutura ? now : programa.em ?? antiga?.em ?? now,
          numeros: programa.numeros.map((numero) => {
            const antigo = antiga?.numeros.find((item) => item.id === numero.id);
            const mudou =
              !antigo ||
              antigo.numero !== numero.numero ||
              antigo.padrao !== numero.padrao ||
              antigo.totalPares !== numero.totalPares ||
              antigo.paresCheia !== numero.paresCheia ||
              (antigo.ferra || "") !== (numero.ferra || "") ||
              Boolean(antigo.modoSaldo) !== Boolean(numero.modoSaldo);
            return { ...numero, em: mudou ? now : numero.em ?? antigo?.em ?? 0 };
          }),
        };
      }),
    };
  });
  return { ...depois, date, maquinas, apagados };
}

function padraoDaQuantidade(produtos: ProdutoCatalogo[], produtoId: string, quantidade: string, versao = "") {
  const produto = produtos.find((item) => item.id === produtoId);
  const qtd = Math.max(0, Math.round(parseNum(quantidade)));
  const linhas = produto?.valores.filter((item) => item.qtd === qtd) ?? [];
  const escolhida = versao ? linhas.find((item) => String(item.versao || 1) === versao) : linhas.find((item) => (item.versao || 1) === 1) || linhas[0];
  return escolhida?.padrao || "";
}

function versoesDaQuantidade(produtos: ProdutoCatalogo[], produtoId: string, quantidade: string) {
  const produto = produtos.find((item) => item.id === produtoId);
  const qtd = Math.max(0, Math.round(parseNum(quantidade)));
  return (produto?.valores ?? []).filter((item) => item.qtd === qtd).sort((a, b) => a.versao - b.versao);
}

function nomesDasVersoes(linhas: ValorMatriz[]) {
  const nomes: Record<string, string> = {};
  for (const linha of linhas) {
    const nome = linha.apelido?.trim();
    if (nome && !nomes[String(linha.versao)]) nomes[String(linha.versao)] = nome;
  }
  return nomes;
}

function rotuloVersao(item: { versao: number; padrao: string; apelido?: string }) {
  const numero = item.padrao.replace(".", ",");
  const nome = item.apelido?.trim();
  return nome ? `${nome} · ${numero}` : `Versão ${item.versao} · ${numero}`;
}

function versaoSalva(produtos: ProdutoCatalogo[], produtoId: string, quantidade: string, padrao: string) {
  const linhas = versoesDaQuantidade(produtos, produtoId, quantidade);
  const achada = linhas.find((item) => Math.abs(parseNum(item.padrao) - parseNum(padrao)) < 0.001);
  return String(achada?.versao || linhas[0]?.versao || 1);
}

function paresDaCaixa(produtos: ProdutoCatalogo[], produtoId: string, numero: string) {
  return produtos.find((item) => item.id === produtoId)?.caixas.find((item) => item.numero === numero)?.pares || "";
}

function valoresVisiveis(produtos: ProdutoCatalogo[], produtoId: string, padrao: string) {
  const ligado = produtos.find((item) => item.id === produtoId);
  if (ligado) return ligado.valores;
  const alvo = parseNum(padrao);
  if (!(alvo > 0)) return [];
  const donos = produtos.filter((item) => item.valores.some((linha) => Math.abs(parseNum(linha.padrao) - alvo) < 0.001));
  return donos.length === 1 ? donos[0].valores : [];
}

function matrizesEstabelecidas(produtos: ProdutoCatalogo[], produtoId: string, numero: { ferra?: string; padrao: string }) {
  const valores = valoresVisiveis(produtos, produtoId, numero.padrao);
  const salva = Math.round(parseNum(numero.ferra || ""));
  if (salva > 0 && (valores.length === 0 || valores.some((linha) => linha.qtd === salva))) return String(salva);
  const peloPadrao = valores.find((linha) => Math.abs(parseNum(linha.padrao) - parseNum(numero.padrao)) < 0.001);
  return peloPadrao ? String(peloPadrao.qtd) : salva > 0 ? String(salva) : "";
}

function nomeLimpo(nome: string) {
  return nome.replace(/\s*\(\s*\d+\s*º\s*prog\.?\s*\)\s*$/i, "").trim();
}

function ordemPrograma(programa: Programa) {
  if (programa.ordem > 0) return programa.ordem;
  const achado = programa.nome.match(/(\d+)\s*º/);
  return achado ? Number(achado[1]) : 99;
}

function tituloPrograma(programa: Programa) {
  return nomeLimpo(programa.nome) || programa.nome || "Programa";
}

function ordenarNumeros(numeros: Numero[]) {
  return [...numeros].sort((a, b) => {
    const ia = NUMEROS_MATRIZ.indexOf(a.numero as (typeof NUMEROS_MATRIZ)[number]);
    const ib = NUMEROS_MATRIZ.indexOf(b.numero as (typeof NUMEROS_MATRIZ)[number]);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}

function progressoPrograma(programa: Programa) {
  let total = 0;
  let verde = 0;
  let ambar = 0;
  for (const numero of programa.numeros || []) {
    const conta = calcNumber(numero);
    total += conta.totalHoras;
    verde += conta.horasBaixadas;
    ambar += conta.horasSaldo;
  }
  return {
    verde: total > 0 ? Math.min(100, (verde / total) * 100) : 0,
    ambar: total > 0 ? Math.min(100, (ambar / total) * 100) : 0,
  };
}

function assinatura(dia: HorasDia) {
  return JSON.stringify({ maquinas: dia.maquinas, apagados: dia.apagados });
}

const CHAVE_VISIVEIS = "eva-horas-visiveis";

function lerVisiveisHoras(): MachineId[] | null {
  try {
    const bruto = localStorage.getItem(CHAVE_VISIVEIS);
    if (!bruto) return null;
    const lista = JSON.parse(bruto) as unknown;
    if (!Array.isArray(lista)) return null;
    return lista.filter((item): item is MachineId => typeof item === "string");
  } catch {
    return null;
  }
}

export function AcompanhamentoHoras({
  aoVoltar,
  onProducao,
  enviarProducao,
  remoto,
  onGravar,
  modelos,
  permanente = false,
  somenteProdutos = false,
  catalogoRemoto = null,
  onCatalogo,
}: {
  aoVoltar: { current: (() => boolean) | null };
  onProducao: (machine: MachineId, numero: string, pares: number, date: string, turno: Turno) => void;
  enviarProducao: boolean;
  remoto: HorasDia | null;
  onGravar: (dia: HorasDia) => void;
  modelos: readonly MachineId[];
  permanente?: boolean;
  somenteProdutos?: boolean;
  catalogoRemoto?: CatalogoSync | null;
  onCatalogo?: (catalogo: CatalogoSync) => void;
}) {
  const turnoAtivo: Turno = "1";
  const dia = diaDasHoras();
  const [data, setData] = useState<Data>({ maquinas: [] });
  const [screen, setScreen] = useState<"home" | "maq" | "prog" | "produtos" | "produto">(somenteProdutos ? "produtos" : "home");
  const [currentMaqId, setCurrentMaqId] = useState<string | null>(null);
  const [currentProgId, setCurrentProgId] = useState<string | null>(null);
  const [openNums, setOpenNums] = useState<Set<string>>(new Set());
  const [modalProg, setModalProg] = useState<{ editId: string | null } | null>(null);
  const [ficha, setFicha] = useState(false);
  const [saldoCampo, setSaldoCampo] = useState(false);
  const [modalNum, setModalNum] = useState<{ editId: string | null } | null>(null);
  const [numeroEscolhido, setNumeroEscolhido] = useState("");
  const [moldesCampo, setMoldesCampo] = useState("1");
  const [nomeCampo, setNomeCampo] = useState("");
  const [docCampo, setDocCampo] = useState("");
  const [corCampo, setCorCampo] = useState("");
  const [produtoCampo, setProdutoCampo] = useState("");
  const [produtos, setProdutos] = useState<ProdutoCatalogo[]>(() => lerCatalogoLocal().produtos);
  const apagadosCatalogo = useRef(lerCatalogoLocal().apagados);
  const catalogoEnviado = useRef("");
  const [novoProduto, setNovoProduto] = useState("");
  const [nomeProduto, setNomeProduto] = useState("");
  const [versaoCampo, setVersaoCampo] = useState("1");
  const [versaoAberta, setVersaoAberta] = useState(1);
  const [nomesVersao, setNomesVersao] = useState<Record<string, string>>({});
  const [qtdLinha, setQtdLinha] = useState("1");
  const [padraoLinha, setPadraoLinha] = useState("");
  const [linhasPadrao, setLinhasPadrao] = useState<ValorMatriz[]>([]);
  const [caixasProduto, setCaixasProduto] = useState<CaixaProduto[]>([]);
  const [numCaixa, setNumCaixa] = useState("");
  const [paresCaixa, setParesCaixa] = useState("");
  const [produtoEditId, setProdutoEditId] = useState<string | null>(null);
  const [abaProduto, setAbaProduto] = useState<"caixa" | "padrao" | "cor">("caixa");
  const [coresProduto, setCoresProduto] = useState<CorProduto[]>([]);
  const [corNova, setCorNova] = useState("");
  const [corAberta, setCorAberta] = useState<string | null>(null);
  const [baseCampo, setBaseCampo] = useState("");
  const [padraoCampo, setPadraoCampo] = useState("");
  const [paresCampo, setParesCampo] = useState("");
  const [caixaCampo, setCaixaCampo] = useState("");
  const [pergunta, setPergunta] = useState<{ numId: string; idx: number; atual: Destino } | null>(null);
  const [apagar, setApagar] = useState<{ tipo: "programa" } | { tipo: "numero"; id: string } | null>(null);
  const [apagarProduto, setApagarProduto] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [folgaTeclado, setFolgaTeclado] = useState(0);
  const [engrenagem, setEngrenagem] = useState(false);
  const [visiveisHoras, setVisiveisHoras] = useState<MachineId[] | null>(() => lerVisiveisHoras());
  useEffect(() => {
    if (!modalProg && !modalNum) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => {
      const coberto = window.innerHeight - vv.height - vv.offsetTop;
      setFolgaTeclado(coberto > 80 ? Math.round(coberto) : 0);
    };
    medir();
    vv.addEventListener("resize", medir);
    vv.addEventListener("scroll", medir);
    return () => {
      vv.removeEventListener("resize", medir);
      vv.removeEventListener("scroll", medir);
      setFolgaTeclado(0);
    };
  }, [modalProg, modalNum]);

  useEffect(() => {
    const local = lerCatalogoLocal();
    const memoria: CatalogoSync = { v: 1, salvoEm: 0, produtos, apagados: apagadosCatalogo.current, ligacoes: local.ligacoes ?? [] };
    const pacote = juntarCatalogo(lerCatalogoLocal(), memoria);
    if (assinaturaCatalogo(pacote) !== assinaturaCatalogo(memoria)) {
      apagadosCatalogo.current = pacote.apagados;
      catalogoEnviado.current = assinaturaCatalogo(pacote);
      setProdutos(pacote.produtos);
      return;
    }
    salvarCatalogoLocal({ ...pacote, salvoEm: Date.now() });
    if (pacote.produtos.length === 0 && pacote.apagados.length === 0) return;
    const assinatura = assinaturaCatalogo(pacote);
    if (assinatura === catalogoEnviado.current) return;
    catalogoEnviado.current = assinatura;
    onCatalogo?.(pacote);
  }, [produtos, onCatalogo]);

  useEffect(() => {
    if (!catalogoRemoto) return;
    setProdutos((atual) => {
      const local = { v: 1 as const, salvoEm: 0, produtos: atual, apagados: apagadosCatalogo.current, ligacoes: lerCatalogoLocal().ligacoes ?? [] };
      const junto = juntarCatalogo(local, catalogoRemoto);
      if (assinaturaCatalogo(junto) === assinaturaCatalogo(local)) return atual;
      apagadosCatalogo.current = junto.apagados;
      if (assinaturaCatalogo(junto) === assinaturaCatalogo(catalogoRemoto)) catalogoEnviado.current = assinaturaCatalogo(junto);
      return junto.produtos;
    });
  }, [catalogoRemoto]);

  aoVoltar.current = () => {
    if (pergunta) {
      setPergunta(null);
      return true;
    }
    if (apagarProduto) {
      setApagarProduto(null);
      return true;
    }
    if (apagar) {
      setApagar(null);
      return true;
    }
    if (modalNum) {
      setModalNum(null);
      return true;
    }
    if (modalProg) {
      setModalProg(null);
      return true;
    }
    if (screen === "prog") {
      setOpenNums(new Set());
      setScreen("maq");
      return true;
    }
    if (screen === "produto") {
      setScreen("produtos");
      return true;
    }
    if (screen === "produtos") {
      if (somenteProdutos) return false;
      setScreen("home");
      return true;
    }
    if (screen === "maq") {
      setScreen("home");
      return true;
    }
    return false;
  };
  useEffect(() => {
    return () => {
      aoVoltar.current = null;
    };
  }, [aoVoltar]);

  useEffect(() => {
    const hoje = diaDasHoras();
    const local = lerHorasLocal();
    setData(dadosDe(local && (permanente || local.date === hoje) ? local : horasVazias(hoje)));
  }, [permanente]);

  useEffect(() => {
    if (!remoto || (!permanente && remoto.date !== diaDasHoras())) return;
    setData((atual) => {
      if (!atual.maquinas.length) return atual;
      const local = paraDia(atual);
      const junto = juntarHoras(permanente ? { ...local, date: remoto.date } : local, remoto);
      if (!junto || assinatura(junto) === assinatura(paraDia(atual))) return atual;
      return dadosDe(junto);
    });
  }, [remoto]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const hoje = diaDasHoras();
      setData((atual) => (permanente || atual.date === hoje ? atual : dadosDe(horasVazias(hoje))));
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  const enviado = useRef(false);
  useEffect(() => {
    if (!data.maquinas.length || enviado.current) return;
    enviado.current = true;
    const maquinas = data.maquinas.map((maquina) => ({
      ...maquina,
      programas: (maquina.programas || []).map((programa) => ({
        ...programa,
        numeros: (programa.numeros || []).map((numero) => {
          const caixas = caixasDe(numero).map((caixa) =>
            caixa && (caixa.destino === "baixada" || caixa.destino === "saldo") && (!caixa.date || !caixa.turno)
              ? { destino: caixa.destino, date: dia, turno: turnoAtivo }
              : caixa,
          );
          return { ...numero, caixas, marcadas: caixas.map((caixa) => Boolean(caixa?.destino)) };
        }),
      })),
    }));
    setData((atual) => ({ ...atual, maquinas }));
    onGravar(paraDia({ ...data, date: diaDasHoras(), maquinas }));
    for (const maquina of maquinas) {
      const nome = idHoras(maquina.id);
      if (!nome || !enviarProducao) continue;
      for (const item of somasDe(maquina).values()) {
        if (item.pares <= 0) continue;
        onProducao(nome, item.numero, Math.floor(item.pares), item.date, item.turno);
      }
    }
  }, [data, dia, turnoAtivo, onProducao, enviarProducao]);

  useEffect(() => {
    if (!data.maquinas.length || (!permanente && data.date !== diaDasHoras())) return;
    salvarHorasLocal(paraDia(data));
  }, [data]);

  const maq = data.maquinas.find((m) => m.id === currentMaqId);
  const prog = maq?.programas.find((p) => p.id === currentProgId);

  function updateMaq(id: string, updater: (m: Maquina) => Maquina) {
    setData((d) => {
      const existe = d.maquinas.some((m) => m.id === id);
      const base = existe ? d.maquinas : [...d.maquinas, { id, nome: id, saldo: 0, obs: "", obsEm: 0, programas: [] }];
      const next = carimbar(d, {
        ...d,
        maquinas: base.map((m) => (m.id === id ? updater(m) : m)),
      }, permanente ? d.date : undefined);
      onGravar(paraDia(next));
      return next;
    });
  }

  function somasDe(m: Maquina) {
    const mapa = new Map<string, { date: string; turno: Turno; numero: string; pares: number }>();
    for (const programa of m.programas || []) {
      for (const numero of programa.numeros || []) {
        const limpo = numeroLimpo(numero.numero);
        if (!limpo) continue;
        const conta = calcNumber(numero);
        const caixas = caixasDe(numero);
        for (let i = 0; i < conta.totalCaixas; i++) {
          const caixa = caixas[i];
          if (caixa?.destino !== "baixada" || !caixa.date || !caixa.turno) continue;
          const pares = i < conta.qtdCheias ? conta.paresCheia : conta.ultima;
          const chave = `${caixa.date}|${caixa.turno}|${limpo}`;
          const atual = mapa.get(chave) ?? { date: caixa.date, turno: caixa.turno, numero: limpo, pares: 0 };
          atual.pares += pares;
          mapa.set(chave, atual);
        }
      }
    }
    return mapa;
  }

  function publicarDiff(antes: Maquina, depois: Maquina) {
    if (!enviarProducao) return;
    const origem = somasDe(antes);
    const final = somasDe(depois);
    for (const chave of new Set([...origem.keys(), ...final.keys()])) {
      const paresAntes = origem.get(chave)?.pares ?? 0;
      const item = final.get(chave) ?? origem.get(chave);
      const pares = final.get(chave)?.pares ?? 0;
      if (!item || pares === paresAntes) continue;
      const nome = idHoras(depois.id);
      if (nome) onProducao(nome, item.numero, Math.floor(pares), item.date, item.turno);
    }
  }

  function definirCaixa(numId: string, idx: number, destino: Destino | null) {
    if (!maq || !prog) return;
    const depois: Maquina = {
      ...maq,
      programas: maq.programas.map((p) =>
        p.id === prog.id
          ? {
              ...p,
              numeros: p.numeros.map((n) => {
                if (n.id !== numId) return n;
                const caixas = caixasDe(n);
                const atual = caixas[idx];
                if (destino === "baixada") {
                  caixas[idx] =
                    atual?.destino === "baixada" && atual.date && atual.turno
                      ? atual
                      : { destino: "baixada", date: dia, turno: turnoAtivo, em: Date.now() };
                } else if (destino === "saldo") {
                  caixas[idx] = { destino: "saldo", date: atual?.date || dia, turno: atual?.turno || turnoAtivo, em: Date.now() };
                } else {
                  caixas[idx] = { destino: null, em: Date.now() };
                }
                return { ...n, caixas, marcadas: caixas.map((item) => Boolean(item?.destino)) };
              }),
            }
          : p
      ),
    };
    updateMaq(maq.id, () => depois);
    publicarDiff(maq, depois);
  }

  function alternarVisivel(id: MachineId) {
    const todas = maquinasDoFiltro(modelos);
    const base = visiveisHoras ?? todas;
    const proxima = base.includes(id) ? base.filter((item) => item !== id) : [...base, id];
    localStorage.setItem(CHAVE_VISIVEIS, JSON.stringify(proxima));
    setVisiveisHoras(proxima);
  }

  function entrarMaquina(id: MachineId) {
    setCurrentMaqId(id);
    setScreen("maq");
    setData((atual) =>
      atual.maquinas.some((item) => item.id === id)
        ? atual
        : { ...atual, maquinas: [...atual.maquinas, { id, nome: id, saldo: 0, obs: "", obsEm: 0, programas: [] }] },
    );
  }

  function clicarCaixa(num: Numero, idx: number) {
    const atual = destinoCaixa(num, idx);
    const modo: Destino = num.modoSaldo ? "saldo" : "baixada";
    if (!atual) {
      definirCaixa(num.id, idx, modo);
      return;
    }
    if (atual === modo) {
      definirCaixa(num.id, idx, null);
      return;
    }
    setPergunta({ numId: num.id, idx, atual });
  }

  return (
    <div className={screen === "home" || screen === "maq" || screen === "prog" || screen === "produtos" || screen === "produto" ? "flex h-full min-h-0 flex-col text-fg" : "h-full min-h-0 overflow-y-auto text-fg"}>
      {screen === "home" && (
        <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:max-w-6xl lg:py-4">
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="Máquinas visíveis"
              onClick={() => setEngrenagem(true)}
              className="absolute right-0 top-0 grid size-10 place-items-center rounded-xl text-accent"
            >
              <Settings className="size-5" strokeWidth={2} />
            </button>
            <div className="mx-auto w-fit">
              <h2 className="text-center font-display text-4xl leading-none text-accent lg:text-3xl">Horas</h2>
              <div className="mt-2 h-px w-full bg-hair" />
            </div>
          </div>
          <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(data.date || dia)}</p>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {(() => {
              const todas = maquinasDoFiltro(modelos);
              const grade = todas.filter((id) => !visiveisHoras || visiveisHoras.includes(id));
              if (grade.length === 0) {
                return <p className="py-8 text-center text-sm text-muted">Nenhuma máquina visível.</p>;
              }
              return (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
              {grade.map((id) => {
                const m = data.maquinas.find((item) => item.id === id) ?? { id, nome: id, saldo: 0, obs: "", obsEm: 0, programas: [] };
                const totais = totaisMaquina(m);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => entrarMaquina(id)}
                    className="flex h-full flex-col rounded-2xl border border-rule bg-miolo px-2 py-3 text-left shadow-[0_4px_14px_rgba(29,42,58,0.10)] sm:px-3"
                  >
                    <span className="mx-auto block w-fit shrink-0">
                      <span className="block text-center font-display text-2xl leading-none lg:text-xl">{id}</span>
                      <span className="mt-2 block h-px w-full bg-hair" />
                    </span>
                    <span className="mt-3 grid flex-1 grid-cols-2 items-start">
                      <span className="border-r border-hair pr-1.5 text-center sm:pr-3">
                        <span className="flex h-8 items-start justify-center text-[11px] font-semibold leading-tight text-muted sm:h-9 sm:text-sm">Horas Baixadas</span>
                        <span className="mt-1 block font-display text-2xl leading-none tabular-nums text-emerald-800 lg:text-xl">{formatHours(totais.hb)}</span>
                      </span>
                      <span className="pl-1.5 text-center sm:pl-3">
                        <span className="flex h-8 items-start justify-center text-[11px] font-semibold leading-tight text-muted sm:h-9 sm:text-sm">Saldo</span>
                        <span className="mt-1 block font-display text-2xl leading-none tabular-nums text-amber-800 lg:text-xl">{formatHours(totais.sd)}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
              );
            })()}
          </div>
        </div>
      )}
      {engrenagem && screen === "home" ? (
        <div
          className="fixed inset-0 z-[80] grid place-items-center bg-black/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setEngrenagem(false);
          }}
        >
          <div className="flex max-h-[80dvh] w-full max-w-sm flex-col overflow-hidden rounded-[1.75rem] border border-line bg-surface p-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]">
            <p className="shrink-0 text-center font-display text-3xl leading-none text-accent">Máquinas</p>
            <div className="mt-4 grid min-h-0 gap-2 overflow-y-auto">
              {maquinasDoFiltro(modelos).map((id) => {
                const ligado = !visiveisHoras || visiveisHoras.includes(id);
                return (
                  <div key={id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-3 py-3">
                    <span className="font-display text-2xl leading-none">{id}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={ligado}
                      aria-label={id}
                      onClick={() => alternarVisivel(id)}
                      className={`relative h-7 w-12 shrink-0 rounded-full ${ligado ? "bg-accent" : "bg-rule"}`}
                    >
                      <span className={`absolute top-1 size-5 rounded-full bg-white shadow-sm ${ligado ? "left-6" : "left-1"}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {screen === "produtos" && (
        <div className="flex h-full min-h-0 flex-col">
          <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">Produtos</p>
          <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
            <div className="flex shrink-0 justify-end">
              <button
                type="button"
                onClick={() => {
                  setProdutoEditId(null);
                  setNovoProduto("");
                  setNomeProduto("");
                  setLinhasPadrao([]);
                  setNomesVersao({});
                  setVersaoAberta(1);
                  setCaixasProduto([]);
                  setNumCaixa("");
                  setParesCaixa("");
                  setQtdLinha("1");
                  setPadraoLinha("");
                  setAviso("");
                  setAbaProduto("caixa");
                  setCoresProduto([]);
                  setCorNova("");
                  setCorAberta(null);
                  setScreen("produto");
                }}
                className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-accent px-3 font-display text-2xl leading-none text-accent-ink"
              >
                <Plus className="size-5" strokeWidth={2.4} />
                Produto
              </button>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
              {produtos.length === 0 ? (
                <p className="text-sm text-muted">Nenhum produto.</p>
              ) : (
                <div className="grid gap-2">
                  {produtos.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setProdutoEditId(item.id);
                        setNovoProduto(item.codigo);
                        setNomeProduto(item.nome || "");
                        setLinhasPadrao(item.valores);
                        setNomesVersao(nomesDasVersoes(item.valores));
                        setVersaoAberta(item.valores[0]?.versao || 1);
                        setCaixasProduto(item.caixas);
                        setNumCaixa("");
                        setParesCaixa("");
                        setQtdLinha("1");
                        setPadraoLinha("");
                              setAviso("");
                        setAbaProduto("caixa");
                        setCoresProduto(item.cores ?? []);
                        setCorNova("");
                        setCorAberta(null);
                        setScreen("produto");
                      }}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-3 py-3 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-display text-2xl leading-none">{item.codigo}</span>
                        {item.nome ? <span className="mt-1 block truncate text-sm font-semibold text-muted">{item.nome}</span> : null}
                        {(() => {
                          const marcas = [...new Set(item.valores.map((linha) => linha.apelido?.trim()).filter((nome): nome is string => Boolean(nome)))];
                          return marcas.length > 0 ? <span className="mt-1 block truncate text-xs font-semibold text-muted">{marcas.join(" · ")}</span> : null;
                        })()}
                      </span>
                      <span
                        role="button"
                        aria-label={`Remover ${item.codigo}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setApagarProduto(item.id);
                        }}
                        className="grid size-9 shrink-0 place-items-center rounded-lg border border-no-line text-no"
                      >
                        <Trash2 className="size-4.5" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {screen === "produto" && (
        <div className="flex h-full min-h-0 flex-col">
          <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">{produtoEditId ? "Editar produto" : "Novo produto"}</p>
          <label className="mb-1 mt-4 block shrink-0 text-sm font-semibold text-muted">Código</label>
          <div className="shrink-0" data-bloco="">
            <CampoNumero valor={novoProduto} onChange={setNovoProduto} placeholder="Ex: 12345" />
          </div>
          <label className="mb-1 mt-3 block shrink-0 text-sm font-semibold text-muted">Nome</label>
          <input
            value={nomeProduto}
            placeholder="Ex: Chinelo"
            autoCapitalize="words"
            autoCorrect="off"
            enterKeyHint="done"
            onChange={(event) => setNomeProduto(event.target.value.replace(/[^\p{L}\d ]/gu, "").slice(0, 40))}
            className="h-11 w-full shrink-0 rounded-xl border border-line bg-surface px-3"
          />
          <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
            <div className="grid shrink-0 grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.85fr)] gap-2">
              <button type="button" onClick={() => setAbaProduto("caixa")} className={`flex h-11 items-center justify-center rounded-xl px-1.5 text-center text-[11px] font-semibold leading-tight tracking-tight ${abaProduto === "caixa" ? "bg-accent text-accent-ink" : "bg-surface text-fg"}`}>Acondicionamento</button>
              <button type="button" onClick={() => setAbaProduto("padrao")} className={`flex h-11 items-center justify-center rounded-xl px-1.5 text-center text-xs font-semibold ${abaProduto === "padrao" ? "bg-accent text-accent-ink" : "bg-surface text-fg"}`}>Padrões</button>
              <button type="button" onClick={() => setAbaProduto("cor")} className={`flex h-11 items-center justify-center rounded-xl px-1.5 text-center text-xs font-semibold ${abaProduto === "cor" ? "bg-accent text-accent-ink" : "bg-surface text-fg"}`}>Cores</button>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            {abaProduto === "caixa" ? (
            <div>
            <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_2.75rem] items-end gap-2">
              <label className="min-w-0">
                <span className="mb-1 block text-xs text-muted">Numeração</span>
                <ListaSelect
                  value={numCaixa}
                  onChange={setNumCaixa}
                  options={[{ value: "", label: "—" }, ...NUMEROS_MATRIZ.map((item) => ({ value: item, label: item }))]}
                />
              </label>
              <label>
                <span className="mb-1 block text-xs text-muted">Pares</span>
                <CampoNumero valor={paresCaixa} onChange={setParesCaixa} placeholder="20" />
              </label>
              <button
                type="button"
                aria-label="Incluir acondicionamento"
                onClick={() => {
                  const pares = paresCaixa.trim();
                  if (!numCaixa || !(parseNum(pares) > 0)) {
                    setAviso("Escolha o número e os pares da caixa.");
                    return;
                  }
                  setCaixasProduto((atual) => [...atual.filter((item) => item.numero !== numCaixa), { numero: numCaixa, pares }].sort((a, b) => NUMEROS_MATRIZ.indexOf(a.numero as (typeof NUMEROS_MATRIZ)[number]) - NUMEROS_MATRIZ.indexOf(b.numero as (typeof NUMEROS_MATRIZ)[number])));
                  setNumCaixa("");
                  setParesCaixa("");
                  setAviso("");
                }}
                className="grid size-11 place-items-center rounded-xl bg-accent text-accent-ink"
              >
                <Plus className="size-5" strokeWidth={2.4} />
              </button>
            </div>
            {caixasProduto.length > 0 ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {caixasProduto.map((linha) => (
                  <div key={linha.numero} className="relative rounded-2xl bg-surface-2 px-3 py-2.5">
                    <p className="pr-6 font-display text-xl leading-none">{linha.numero}</p>
                    <p className="mt-1 text-sm tabular-nums text-muted">{linha.pares} pares</p>
                    <button type="button" aria-label="Remover" onClick={() => setCaixasProduto((atual) => atual.filter((item) => item.numero !== linha.numero))} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-lg text-no">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            </div>
            ) : abaProduto === "padrao" ? (
            <div>
            {(() => {
              const numeros = [...new Set([versaoAberta, ...linhasPadrao.map((item) => item.versao || 1), ...Object.keys(nomesVersao).map((item) => Number(item))])].filter((item) => item > 0).sort((a, b) => a - b);
              return (
                <>
                  <div className="flex gap-2 overflow-x-auto">
                    {numeros.map((versao) => (
                      <button key={versao} type="button" onClick={() => setVersaoAberta(versao)} className={`h-9 shrink-0 rounded-xl px-3 text-sm font-semibold ${versao === versaoAberta ? "bg-accent text-accent-ink" : "bg-surface text-fg"}`}>
                        {nomesVersao[String(versao)]?.trim() || `Versão ${versao}`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const proxima = Math.max(...numeros) + 1;
                        setVersaoAberta(proxima);
                        setNomesVersao((atual) => ({ ...atual, [String(proxima)]: "" }));
                      }}
                      className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-accent"
                      aria-label="Nova versão"
                    >
                      <Plus className="size-4" strokeWidth={2.4} />
                    </button>
                  </div>
                  <label className="mt-3 block">
                    <span className="mb-1 block text-xs text-muted">Nome da versão</span>
                    <input
                      value={nomesVersao[String(versaoAberta)] || ""}
                      placeholder="Ex: Antigo"
                      autoCapitalize="words"
                      autoCorrect="off"
                      enterKeyHint="done"
                      onChange={(event) => {
                        const nome = event.target.value.replace(/[^\p{L}\d ]/gu, "").slice(0, 24);
                        setNomesVersao((atual) => ({ ...atual, [String(versaoAberta)]: nome }));
                      }}
                      className="h-11 w-full rounded-xl border border-line bg-surface px-3"
                    />
                  </label>
                </>
              );
            })()}
            <div className="mt-3 grid grid-cols-[4.5rem_minmax(0,1fr)_2.75rem] items-end gap-2">
              <label>
                <span className="mb-1 block text-xs text-muted">Matrizes</span>
                <ListaSelect
                  value={qtdLinha}
                  onChange={setQtdLinha}
                  options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-xs text-muted">Padrão</span>
                <CampoNumero valor={padraoLinha} onChange={setPadraoLinha} placeholder="15,09" decimal />
              </label>
              <button
                type="button"
                aria-label="Incluir padrão"
                onClick={() => {
                  const padrao = padraoLinha.trim().replace(",", ".");
                  const qtd = Math.round(parseNum(qtdLinha));
                  if (!(qtd > 0) || !(parseNum(padrao) > 0)) {
                    setAviso("Coloque a quantidade e o padrão.");
                    return;
                  }
                  setLinhasPadrao((atual) => {
                    const resto = atual.filter((item) => !(item.qtd === qtd && (item.versao || 1) === versaoAberta));
                    return [...resto, { qtd, padrao, versao: versaoAberta }].sort((a, b) => a.qtd - b.qtd || a.versao - b.versao);
                  });
                  setPadraoLinha("");
                  setAviso("");
                }}
                className="grid size-11 place-items-center rounded-xl bg-accent text-accent-ink"
              >
                <Plus className="size-5" strokeWidth={2.4} />
              </button>
            </div>
            {linhasPadrao.some((item) => (item.versao || 1) === versaoAberta) ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {linhasPadrao.filter((item) => (item.versao || 1) === versaoAberta).map((linha) => (
                  <div key={`${linha.qtd}-${linha.versao}`} className="relative rounded-2xl bg-surface-2 px-3 py-2.5">
                    <p className="pr-6 text-sm font-semibold leading-none">{linha.qtd === 1 ? "1 matriz" : `${linha.qtd} matrizes`}</p>
                    <p className="mt-1 font-display text-xl leading-none tabular-nums">{linha.padrao.replace(".", ",")}</p>
                    <button type="button" aria-label="Remover" onClick={() => setLinhasPadrao((atual) => atual.filter((item) => !(item.qtd === linha.qtd && (item.versao || 1) === (linha.versao || 1))))} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-lg text-no">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            </div>
            ) : (
            <div>
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-xs text-muted">Cor</span>
                  <input
                    value={corNova}
                    placeholder="Preto"
                    autoCapitalize="words"
                    autoCorrect="off"
                    enterKeyHint="done"
                    onChange={(event) => setCorNova(event.target.value.replace(/[^\p{L}\d ]/gu, "").slice(0, 32))}
                    className="h-11 w-full rounded-xl border border-line bg-surface px-3"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Incluir cor"
                  onClick={() => {
                    const nome = corNova.trim();
                    if (!nome) {
                      setAviso("Escreva a cor.");
                      return;
                    }
                    if (coresProduto.some((item) => item.nome.toLocaleLowerCase("pt-BR") === nome.toLocaleLowerCase("pt-BR"))) {
                      setCorAberta(coresProduto.find((item) => item.nome.toLocaleLowerCase("pt-BR") === nome.toLocaleLowerCase("pt-BR"))?.nome ?? nome);
                      setCorNova("");
                      setAviso("");
                      return;
                    }
                    setCoresProduto((atual) => [...atual, { nome, pesos: [] }]);
                    setCorAberta(nome);
                    setCorNova("");
                    setAviso("");
                  }}
                  className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink"
                >
                  <Plus className="size-5" strokeWidth={2.4} />
                </button>
              </div>
              {caixasProduto.length === 0 ? <p className="mt-3 text-sm text-muted">Cadastre os números no acondicionamento.</p> : null}
              <div className="mt-3 grid gap-2">
                {coresProduto.map((cor) => {
                  const aberta = corAberta === cor.nome;
                  return (
                    <div key={cor.nome} className="overflow-hidden rounded-2xl border border-line bg-surface">
                      <div className="flex items-center gap-2 px-3 py-3">
                        <button type="button" onClick={() => setCorAberta(aberta ? null : cor.nome)} className="min-w-0 flex-1 text-left font-display text-2xl leading-none">
                          {cor.nome}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remover ${cor.nome}`}
                          onClick={() => {
                            setCoresProduto((atual) => atual.filter((item) => item.nome !== cor.nome));
                            if (aberta) setCorAberta(null);
                          }}
                          className="grid size-8 shrink-0 place-items-center rounded-lg text-no"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      {aberta && caixasProduto.length > 0 ? (
                        <div className="grid grid-cols-2 gap-2 px-3 pb-3">
                          {caixasProduto.map((caixa) => {
                            const peso = cor.pesos.find((item) => item.numero === caixa.numero)?.kg.replace(".", ",") ?? "";
                            return (
                              <label key={caixa.numero} className="rounded-xl bg-miolo px-2 py-2">
                                <span className="mb-1 block text-xs font-semibold text-muted">Nº {caixa.numero}</span>
                                <CampoNumero
                                  valor={peso}
                                  decimal
                                  placeholder="kg/par"
                                  onChange={(valor) => {
                                    const kg = valor.trim().replace(",", ".");
                                    setCoresProduto((atual) => atual.map((item) => {
                                      if (item.nome !== cor.nome) return item;
                                      const pesos = item.pesos.filter((pesoItem) => pesoItem.numero !== caixa.numero);
                                      if (kg) pesos.push({ numero: caixa.numero, kg });
                                      return { ...item, pesos };
                                    }));
                                  }}
                                />
                              </label>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
            )}
            </div>
          </div>
          {aviso ? <p className="mt-3 shrink-0 text-sm font-semibold text-no">{aviso}</p> : null}
            <button
              type="button"
              onClick={() => {
                const codigo = novoProduto.trim();
                if (!codigo || linhasPadrao.length === 0) {
                  setAviso("Coloque o produto e ao menos um padrão.");
                  return;
                }
                const salvo = { id: produtoEditId || Date.now().toString(), codigo, nome: nomeProduto.trim(), em: Date.now(), valores: linhasPadrao.map((linha) => ({ ...linha, apelido: (nomesVersao[String(linha.versao || 1)] || "").trim() })), caixas: caixasProduto, cores: coresProduto };
                setProdutos((atual) => produtoEditId ? atual.map((item) => item.id === produtoEditId ? salvo : item) : [...atual, salvo]);
                setAviso("");
                setScreen("produtos");
              }}
              className="mt-4 h-12 w-full shrink-0 rounded-2xl bg-ok font-semibold text-ok-ink"
            >
              Salvar
            </button>
        </div>
      )}

      {screen === "maq" && maq && (
        <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:max-w-6xl lg:py-4">
          <div className="mx-auto w-fit shrink-0">
            <h2 className="text-center font-display text-4xl leading-none text-accent lg:text-3xl">{maq.id}</h2>
            <div className="mt-2 h-px w-full bg-hair" />
          </div>
          {(() => {
            const t = totaisMaquina(maq);
            return (
              <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
                <div className="rounded-2xl bg-emerald-50 px-3 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:py-2">
                  <p className="text-sm font-semibold text-emerald-800">Horas baixadas</p>
                  <p className="mt-1 font-display text-3xl leading-none tabular-nums text-emerald-800 lg:text-2xl">{formatHours(t.hb)}</p>
                </div>
                <div className="rounded-2xl bg-amber-50 px-3 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:py-2">
                  <p className="text-sm font-semibold text-amber-800">Saldo</p>
                  <p className="mt-1 font-display text-3xl leading-none tabular-nums text-amber-800 lg:text-2xl">{formatHours(t.sd)}</p>
                </div>
              </div>
            );
          })()}
          <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
            <div className="flex shrink-0 justify-end">
              <button
                type="button"
                onClick={() => { setAviso(""); setNomeCampo(""); setDocCampo(""); setCorCampo(""); setProdutoCampo(""); setBaseCampo(""); setSaldoCampo(false); setModalProg({ editId: null }); }}
                className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-accent px-3 font-display text-2xl leading-none text-accent-ink"
              >
                <Plus className="size-5" strokeWidth={2.4} />
                Programa
              </button>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-2 lg:grid-cols-2">
            {[...(maq.programas || [])]
              .sort((a, b) => {
                const fim = Number(calcProgram(b).concluido) - Number(calcProgram(a).concluido);
                return fim !== 0 ? -fim : ordemPrograma(a) - ordemPrograma(b);
              })
              .map((p) => {
              const c = calcProgram(p);
              const barra = progressoPrograma(p);
              const pct = Math.round(Math.min(100, barra.verde + barra.ambar));
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setCurrentProgId(p.id);
                    setFicha(false);
                    setOpenNums(new Set());
                    setScreen("prog");
                  }}
                  className={`overflow-hidden rounded-2xl border text-left shadow-sm ${p.saldoAntes ? "border-amber-200 bg-amber-50" : c.concluido ? "border-rule bg-surface-2" : "border-line bg-surface"} ${c.concluido ? "opacity-90" : ""}`}
                >
                  <div className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <div className={`truncate font-display text-xl leading-none lg:text-lg ${c.concluido ? "text-muted" : ""}`}>{tituloPrograma(p)} · {p.documento || "—"}</div>
                      <div className="mt-0.5 text-xs text-muted">({p.cor || "—"})</div>
                      {!c.concluido && c.falta > 0.01 ? (
                        <div className="mt-0.5 text-xs font-semibold tabular-nums">{c.atrasado ? `Nº ${c.atrasado.numero} · ${formatHours(c.falta)}` : formatHours(c.falta)}</div>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-xs font-semibold tabular-nums text-emerald-800">HB - {formatHours(c.produzidas)}</div>
                      <div className="mt-0.5 text-xs font-semibold tabular-nums text-amber-800">SD - {formatHours(c.saldo)}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 px-3 pb-2">
                    <div className="flex h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-inset">
                      <div className="h-full bg-emerald-500" style={{ width: `${barra.verde}%` }} />
                      <div className="h-full bg-amber-500" style={{ width: `${barra.ambar}%` }} />
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">{pct}%</span>
                  </div>
                </button>
              );
            })}
          </div>
          </div>
          </div>
        </div>
      )}

      {screen === "prog" && prog && maq && (
        <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:max-w-6xl lg:py-4">
          <div className="flex shrink-0 items-start gap-2">
            <div className="flex w-[5.75rem] shrink-0 justify-start">
              <button
                type="button"
                aria-label="Ficha do programa"
                onClick={() => setFicha(true)}
                className="grid size-11 place-items-center rounded-2xl border border-rule bg-miolo text-accent"
              >
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v6" strokeLinecap="round" />
                  <circle cx="12" cy="7.5" r="0.9" fill="currentColor" stroke="none" />
                </svg>
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="mx-auto w-fit max-w-full">
                <h2 className="text-center font-display text-3xl leading-none text-accent lg:text-2xl">
                  {nomeLimpo(prog.nome) || "Programa"} · {prog.documento || "—"}
                </h2>
                <div className="mt-2 h-px w-full bg-hair" />
              </div>
              <p className="mt-2 text-center font-display text-2xl leading-none">{prog.cor || "—"}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                aria-label="Editar programa"
                onClick={() => { setAviso(""); setNomeCampo(nomeLimpo(prog.nome)); setDocCampo(prog.documento || ""); setCorCampo(prog.cor || ""); setProdutoCampo(prog.produtoId || ""); setBaseCampo(prog.padraoBase || ""); setSaldoCampo(Boolean(prog.saldoAntes)); setModalProg({ editId: prog.id }); }}
                className="grid size-11 place-items-center rounded-2xl border border-rule bg-miolo text-accent"
              >
                <Pencil className="size-5" />
              </button>
              <button
                type="button"
                aria-label="Apagar programa"
                onClick={() => setApagar({ tipo: "programa" })}
                className="grid size-11 place-items-center rounded-2xl border border-no-line bg-miolo text-no"
              >
                <Trash2 className="size-5" />
              </button>
            </div>
          </div>
          {(() => {
            const c = calcProgram(prog);
            return (
              <div className={`mt-4 grid shrink-0 gap-2 ${c.saldo > 0 ? "grid-cols-3" : "grid-cols-2"}`}>
                <div className="rounded-2xl bg-emerald-50 px-2 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
                  <p className="text-[11px] font-semibold leading-tight text-emerald-800 sm:text-sm">Horas baixadas</p>
                  <p className="mt-1 font-display text-2xl leading-none tabular-nums text-emerald-800 lg:text-xl">{formatHours(c.produzidas)}</p>
                </div>
                <div className="rounded-2xl bg-miolo px-2 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
                  <p className="text-[11px] font-semibold leading-tight text-muted sm:text-sm">Nº em atraso</p>
                  <p className="mt-1 font-display text-2xl leading-none tabular-nums lg:text-xl">
                    {c.atrasado ? c.atrasado.numero : "—"}
                  </p>
                  <p className="mt-1 text-sm font-semibold leading-none tabular-nums text-muted">{c.atrasado ? formatHours(c.atrasado.restante) : "—"}</p>
                </div>
                {c.saldo > 0 ? (
                  <div className="rounded-2xl bg-amber-50 px-2 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
                    <p className="text-[11px] font-semibold leading-tight text-amber-800 sm:text-sm">Saldo</p>
                    <p className="mt-1 font-display text-2xl leading-none tabular-nums text-amber-800 lg:text-xl">{formatHours(c.saldo)}</p>
                  </div>
                ) : null}
              </div>
            );
          })()}
          <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
            <div className="flex shrink-0 justify-end">
              <button
                type="button"
                onClick={() => { setAviso(""); setNumeroEscolhido(""); setMoldesCampo(""); setVersaoCampo("1"); setPadraoCampo(""); setParesCampo(""); setCaixaCampo(""); setModalNum({ editId: null }); }}
                className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-accent px-3 font-display text-2xl leading-none text-accent-ink"
              >
                <Plus className="size-5" strokeWidth={2.4} />
                Número
              </button>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-2 lg:grid-cols-2">
            {[...ordenarNumeros(prog.numeros || [])]
              .sort((a, b) => Number(calcNumber(a).totalCaixas > 0 && calcNumber(a).restante <= 0.001) - Number(calcNumber(b).totalCaixas > 0 && calcNumber(b).restante <= 0.001))
              .map((n) => {
              const cn = calcNumber(n);
              const open = openNums.has(n.id);
              const concluido = cn.totalCaixas > 0 && cn.restante <= 0.001;
              const verde = cn.totalHoras > 0 ? Math.min(100, (cn.horasBaixadas / cn.totalHoras) * 100) : 0;
              const ambar = cn.totalHoras > 0 ? Math.min(100 - verde, (cn.horasSaldo / cn.totalHoras) * 100) : 0;
              return (
                <div key={n.id} className={`overflow-hidden rounded-2xl border shadow-sm ${concluido ? "border-rule bg-surface-2 opacity-90" : "border-line bg-surface"}`}>
                  <button
                    type="button"
                    onClick={() => setOpenNums((s) => (s.has(n.id) ? new Set() : new Set([n.id])))}
                    className="w-full text-left"
                  >
                    <span className="flex w-full items-center justify-between gap-2 px-3 py-2">
                      <span className={`font-display text-xl leading-none lg:text-lg ${concluido ? "text-muted" : ""}`}>Nº {n.numero}</span>
                      <span className="flex items-center gap-2">
                        <span className={`font-display text-xl leading-none tabular-nums lg:text-lg ${concluido ? "text-muted" : "text-accent"}`}>{formatHours(cn.restante)}</span>
                        <ChevronDown className={`size-4 shrink-0 text-muted transition ${open ? "rotate-180" : ""}`} />
                      </span>
                    </span>
                    {faixaDoNumero(n).length > 0 ? (
                      <span className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg bg-miolo px-2 py-1 text-[11px] font-semibold text-muted">
                        {faixaDoNumero(n).map((parte) => (
                          <span key={parte} className="min-w-0 truncate">{parte}</span>
                        ))}
                      </span>
                    ) : null}
                    <span className="flex items-center gap-2 px-3 pb-2">
                      <span className="flex h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-inset">
                        <span className="block h-full shrink-0 bg-emerald-500" style={{ width: `${verde}%` }} />
                        <span className="block h-full shrink-0 bg-amber-500" style={{ width: `${ambar}%` }} />
                      </span>
                      <span className="shrink-0 text-xs font-semibold tabular-nums">{Math.round(verde + ambar)}%</span>
                    </span>
                  </button>
                  {open && (
                    <>
                    <div className="bg-inset px-3 pb-3 pt-3">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(n.modoSaldo)}
                          aria-label={n.modoSaldo ? "Próximas caixas vão para o saldo" : "Próximas caixas vão para horas baixadas"}
                          onClick={() => {
                            setPergunta(null);
                            updateMaq(maq.id, (m) => ({
                              ...m,
                              programas: m.programas.map((p) =>
                                p.id === prog.id
                                  ? {
                                      ...p,
                                      numeros: p.numeros.map((item) => (item.id === n.id ? { ...item, modoSaldo: !item.modoSaldo } : item)),
                                    }
                                  : p
                              ),
                            }));
                          }}
                          className={`relative h-7 w-12 shrink-0 rounded-full ${n.modoSaldo ? "bg-amber-500" : "bg-rule"}`}
                        >
                          <span className={`absolute top-1 size-5 rounded-full bg-white shadow-sm ${n.modoSaldo ? "left-6" : "left-1"}`} />
                        </button>
                      </div>
                      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(3.6rem,1fr))] gap-2">
                        {(() => {
                          let saldo = 0;
                          let horas = 0;
                          return Array.from({ length: cn.totalCaixas }, (_, i) => {
                            if (caixaDeOutroTurno(n, i, turnoAtivo, dia, permanente)) return null;
                            const pares = i < cn.qtdCheias ? cn.paresCheia : cn.ultima;
                            const destino = destinoCaixa(n, i);
                            const ordem = destino === "saldo" ? ++saldo : ++horas;
                            return (
                              <button
                                key={i}
                                type="button"
                                onClick={() => clicarCaixa(n, i)}
                                className={`rounded-xl border-2 px-1.5 py-1.5 text-center ${destino === "saldo" ? "border-amber-500 bg-amber-50 text-amber-800" : destino === "baixada" ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-line bg-surface text-fg"}`}
                              >
                                <span className="block font-display text-xl leading-none">{ordem}</span>
                                <span className="mx-auto mt-1 block h-px w-6 bg-hair" />
                                <span className="mt-1 block text-xs font-semibold tabular-nums">{Math.round(pares)}p</span>
                              </button>
                            );
                          });
                        })()}
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 px-3 py-3">
                      <button
                        type="button"
                        aria-label="Editar número"
                        onClick={() => { const qtd = matrizesEstabelecidas(produtos, prog.produtoId || "", n); setAviso(""); setNumeroEscolhido(n.numero); setMoldesCampo(qtd); setVersaoCampo(versaoSalva(produtos, prog.produtoId || "", qtd, n.padrao || "")); setPadraoCampo(n.padrao || ""); setParesCampo(n.totalPares || ""); setCaixaCampo(n.paresCheia || ""); setModalNum({ editId: n.id }); }}
                        className="grid size-9 place-items-center rounded-lg border border-rule bg-transparent text-accent"
                      >
                        <Pencil className="size-4.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Remover número"
                        onClick={() => setApagar({ tipo: "numero", id: n.id })}
                        className="grid size-9 place-items-center rounded-lg border border-no-line bg-transparent text-no"
                      >
                        <Trash2 className="size-4.5" />
                      </button>
                    </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          </div>
          </div>
        </div>
      )}

      {apagarProduto ? (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/40 p-4" onClick={() => setApagarProduto(null)}>
          <div
            className="w-full max-w-md rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-center font-display text-4xl leading-none text-accent">Remover produto</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setApagarProduto(null)} className="h-12 rounded-2xl bg-inset font-semibold text-fg">
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = apagarProduto;
                  const em = Date.now();
                  apagadosCatalogo.current = [...apagadosCatalogo.current.filter((alvo) => alvo.id !== id), { id, em }];
                  setProdutos((atual) => atual.filter((alvo) => alvo.id !== id));
                  setApagarProduto(null);
                }}
                className="h-12 rounded-2xl bg-no font-semibold text-no-ink"
              >
                Remover
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {apagar && prog && maq ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setApagar(null)}>
          <div
            className="w-full max-w-md rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-center font-display text-4xl leading-none text-accent">
              {apagar.tipo === "programa" ? "Apagar programa" : "Remover número"}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setApagar(null)} className="h-12 rounded-2xl bg-inset font-semibold text-fg">
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (apagar.tipo === "programa") {
                    updateMaq(maq.id, (m) => ({ ...m, programas: m.programas.filter((p) => p.id !== prog.id) }));
                    setApagar(null);
                    setScreen("maq");
                    return;
                  }
                  const id = apagar.id;
                  updateMaq(maq.id, (m) => ({
                    ...m,
                    programas: m.programas.map((p) =>
                      p.id === prog.id ? comPadrao({ ...p, numeros: p.numeros.filter((x) => x.id !== id) }) : p,
                    ),
                  }));
                  setApagar(null);
                }}
                className="h-12 rounded-2xl bg-no font-semibold text-no-ink"
              >
                Remover
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {screen === "prog" && ficha && prog ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setFicha(false)}>
          <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]" onClick={(event) => event.stopPropagation()}>
            {(() => {
              const carga = ordenarNumeros(prog.numeros || []).map((numero) => ({ numero, conta: calcNumber({ ...numero, caixas: [], marcadas: [] }) }));
              let segura = carga[0] ?? null;
              for (const item of carga) {
                if (!segura || item.conta.totalHoras > segura.conta.totalHoras) segura = item;
              }
              const empate = Boolean(segura) && carga.every((item) => Math.round(item.conta.totalHoras * 60) === Math.round(segura!.conta.totalHoras * 60));
              return (
                <>
                  <p className="text-center font-display text-4xl leading-none text-accent">Ficha</p>
                  <p className="mt-2 text-center text-sm font-semibold">{nomeLimpo(prog.nome) || "Programa"} · {prog.documento || "—"}</p>
                  <p className="mt-1 text-center text-sm text-muted">{prog.cor || "—"}</p>
                  <p className="mt-4 text-center text-sm font-semibold">
                    {empate || !segura ? "Ninguém segurava a hora" : `Segurava Nº ${segura.numero.numero} · ${formatHours(segura.conta.totalHoras)}`}
                  </p>
                  <div className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto">
                    {carga.map(({ numero, conta }) => (
                      <div key={numero.id} className="rounded-2xl bg-miolo px-3 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="font-display text-2xl leading-none">Nº {numero.numero}</p>
                          <p className="font-display text-2xl leading-none tabular-nums text-accent">{formatHours(conta.totalHoras)}</p>
                        </div>
                        <p className="mt-2 text-sm font-semibold text-muted">
                          {Math.round(conta.totalPares)} pares · {conta.totalCaixas} {conta.totalCaixas === 1 ? "caixa" : "caixas"} · {Math.round(conta.paresCheia)}p
                        </p>
                        <p className="mt-1 text-sm font-semibold text-muted">
                          padrão {(numero.padrao || "—").replace(".", ",")}
                          {Math.round(parseNum(numero.ferra || "")) > 0 ? ` · ${Math.round(parseNum(numero.ferra || ""))} mat` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : null}

      {pergunta && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setPergunta(null)}>
          <div className="w-full max-w-md rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]" onClick={(event) => event.stopPropagation()}>
            <p className="text-center font-display text-4xl leading-none text-accent">
              {pergunta.atual === "saldo" ? "Caixa no saldo" : "Caixa nas horas"}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  definirCaixa(pergunta.numId, pergunta.idx, null);
                  setPergunta(null);
                }}
                className="h-12 rounded-2xl bg-inset font-semibold text-fg"
              >
                Desmarcar
              </button>
              <button
                type="button"
                onClick={() => {
                  definirCaixa(pergunta.numId, pergunta.idx, pergunta.atual === "saldo" ? "baixada" : "saldo");
                  setPergunta(null);
                }}
                className="h-12 rounded-2xl bg-accent font-semibold text-accent-ink"
              >
                {pergunta.atual === "saldo" ? "Tornar hora" : "Tornar saldo"}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalProg && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setModalProg(null)}>
          <form
            data-teclado=""
            className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
            style={{ marginBottom: folgaTeclado }}
            onClick={(event) => event.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (e.currentTarget.dataset.salvando === "1") return;
              e.currentTarget.dataset.salvando = "1";
              const nome = nomeLimpo(nomeCampo.trim());
              const documento = docCampo.trim();
              const cor = corCampo.trim();
              const saldoAntes = saldoCampo;
              const ordem = modalProg.editId && prog
                ? prog.ordem
                : Math.min(12, (maq?.programas ?? []).reduce((max, item) => Math.max(max, ordemPrograma(item) < 99 ? ordemPrograma(item) : 0), 0) + 1);
              if (!nome || !maq) {
                e.currentTarget.dataset.salvando = "";
                setAviso("Coloque o programa.");
                return;
              }
              if (!modalProg.editId && !produtoCampo) {
                e.currentTarget.dataset.salvando = "";
                setAviso(produtos.length ? "Escolha o produto." : "Cadastre um produto antes.");
                return;
              }
              if (modalProg.editId) {
                updateMaq(maq.id, (m) => ({
                  ...m,
                  programas: m.programas.map((p) => {
                    if (p.id !== modalProg.editId) return p;
                    const numeros = saldoAntes && !p.saldoAntes ? p.numeros.map((numero) => ({ ...numero, ...numeroSaldo(numero) })) : p.numeros;
                    return { ...p, nome, documento, cor, ordem, saldoAntes, produtoId: produtoCampo, numeros };
                  }),
                }));
              } else {
                const id = Date.now().toString();
                updateMaq(maq.id, (m) => ({
                  ...m,
                  programas: m.programas.some((item) => item.id === id)
                    ? m.programas
                    : [...m.programas, { id, nome, documento, cor, ordem: 0, saldoAntes, produtoId: produtoCampo, numeros: [] }],
                }));
              }
              setAviso("");
              setModalProg(null);
            }}
          >
            <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">
              {modalProg.editId ? "Editar programa" : "Adicionar programa"}
            </p>
            <div className="mt-4 flex shrink-0 items-center justify-center gap-3">
              <span className="text-sm font-semibold text-muted">Saldo</span>
              <button
                type="button"
                role="switch"
                aria-checked={saldoCampo}
                onClick={() => setSaldoCampo((atual) => !atual)}
                className={`relative h-7 w-12 shrink-0 rounded-full ${saldoCampo ? "bg-amber-500" : "bg-rule"}`}
              >
                <span className={`absolute top-1 size-5 rounded-full bg-white shadow-sm ${saldoCampo ? "left-6" : "left-1"}`} />
              </button>
            </div>
            <div className="mt-4 grid min-h-0 flex-1 gap-3 overflow-y-auto">
              <div className="grid grid-cols-2 gap-2">
                <label data-bloco="">
                  <span className="mb-1 block text-sm font-semibold text-muted">Programa</span>
                  <CampoNumero valor={nomeCampo} onChange={setNomeCampo} placeholder="336027" />
                </label>
                <label data-bloco="">
                  <span className="mb-1 block text-sm font-semibold text-muted">Documento</span>
                  <CampoNumero valor={docCampo} onChange={setDocCampo} placeholder="28" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="mb-1 block text-sm font-semibold text-muted">Cor</span>
                  <input
                    value={corCampo}
                    placeholder="Preto"
                    autoCapitalize="words"
                    autoCorrect="off"
                    enterKeyHint="done"
                    onChange={(event) => setCorCampo(event.target.value.replace(/[^\p{L}\d ]/gu, "").slice(0, 32))}
                    className="h-11 w-full rounded-xl border border-line bg-surface-2 px-3"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-sm font-semibold text-muted">Produto</span>
                  <ListaSelect
                    value={produtoCampo}
                    onChange={setProdutoCampo}
                    options={[{ value: "", label: "—" }, ...produtos.map((item) => ({ value: item.id, label: rotuloProduto(item) }))]}
                  />
                </label>
              </div>
              {aviso ? <p className="text-sm font-semibold text-no">{aviso}</p> : null}
            </div>
            <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
              <button type="button" onClick={() => setModalProg(null)} className="h-12 rounded-2xl bg-no font-semibold text-no-ink">Cancelar</button>
              <button type="submit" className="h-12 rounded-2xl bg-ok font-semibold text-ok-ink">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {modalNum && prog && maq && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setModalNum(null)}>
          <form
            data-teclado=""
            className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
            style={{ marginBottom: folgaTeclado }}
            onClick={(event) => event.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const numero = numeroEscolhido;
              const totalPares = paresCampo.trim();
              const produto = produtos.find((item) => item.id === prog.produtoId);
              const daCaixa = paresDaCaixa(produtos, prog.produtoId || "", numero);
              const paresCheia = produto ? (modalNum.editId && caixaCampo.trim() ? caixaCampo.trim() : daCaixa) : caixaCampo.trim();
              const padraoAuto = padraoDaQuantidade(produtos, prog.produtoId || "", moldesCampo, versaoCampo);
              const ferra = String(Math.max(0, Math.round(parseNum(moldesCampo))) || "");
              if (produto) {
                if (!numero || !totalPares || !paresCheia || !(parseNum(padraoAuto) > 0)) {
                  setAviso(!parseNum(padraoAuto) ? "Esse produto não tem padrão para essa quantidade de matrizes." : !paresCheia ? "Esse número não tem acondicionamento neste produto." : "Preencha a numeração e os pares.");
                  return;
                }
              } else if (!numero || !totalPares || !paresCheia || !padraoCampo.trim()) {
                setAviso("Preencha a numeração, o padrão e os pares.");
                return;
              }
              const padraoManual = padraoCampo.trim().replace(",", ".");
              const base = parseNum(prog.padraoBase || "");
              const padraoSalvo = produto ? padraoAuto : base > 0 ? "" : padraoManual;
              const aplicar = (numeros: Numero[]) => (produto ? numeros : comPadrao({ ...prog, numeros }).numeros);
              if (modalNum.editId) {
                updateMaq(maq.id, (m) => ({
                  ...m,
                  programas: m.programas.map((p) =>
                    p.id === prog.id
                      ? {
                          ...p,
                          numeros: ordenarNumeros(aplicar(p.numeros.map((n) =>
                            n.id === modalNum.editId
                              ? { ...n, numero, padrao: produto ? padraoSalvo : base > 0 ? n.padrao : padraoManual, totalPares, paresCheia, ferra: produto || base > 0 ? ferra : n.ferra }
                              : n
                          ))),
                        }
                      : p
                  ),
                }));
              } else {
                const id = Date.now().toString();
                updateMaq(maq.id, (m) => ({
                  ...m,
                  programas: m.programas.map((p) =>
                    p.id === prog.id
                      ? {
                          ...p,
                          numeros: ordenarNumeros(aplicar([...p.numeros, (() => {
                            const criado = { id, numero, padrao: produto ? padraoSalvo : base > 0 ? "" : padraoManual, totalPares, paresCheia, ferra: produto || base > 0 ? ferra : "", marcadas: [] as boolean[], caixas: [] as Caixa[], modoSaldo: false };
                            return p.saldoAntes ? { ...criado, ...numeroSaldo(criado) } : criado;
                          })()])),
                        }
                      : p
                  ),
                }));
                setOpenNums(new Set([id]));
              }
              setAviso("");
              setModalNum(null);
            }}
          >
            <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">
              {modalNum.editId ? "Editar número" : "Adicionar número"}
            </p>
            {(() => {
              const paresCaixa = prog.produtoId
                ? (modalNum.editId && caixaCampo.trim() ? caixaCampo.trim() : paresDaCaixa(produtos, prog.produtoId, numeroEscolhido))
                : "";
              const padrao = prog.produtoId
                ? padraoDaQuantidade(produtos, prog.produtoId, moldesCampo, versaoCampo).replace(".", ",")
                : parseNum(prog.padraoBase || "") > 0
                  ? (() => {
                      const base = parseNum(prog.padraoBase || "");
                      const atual = parseNum(moldesCampo) || 1;
                      const outros = prog.numeros.filter((item) => item.id !== modalNum.editId);
                      const soma = outros.reduce((total, item) => total + moldesDe(item), 0) + atual;
                      return textoPadrao((base * atual) / soma);
                    })()
                  : "";
              const puxa = Boolean(prog.produtoId);
              return (
                <div className="mt-4 grid min-h-0 flex-1 gap-3 overflow-y-auto">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-2xl bg-miolo px-3 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
                      <p className="text-sm font-semibold text-muted">Pares caixa</p>
                      {puxa ? (
                        <p className="mt-1 font-display text-3xl leading-none tabular-nums">{paresCaixa || "—"}</p>
                      ) : (
                        <div className="mt-2" data-bloco="">
                          <CampoNumero valor={caixaCampo} onChange={setCaixaCampo} placeholder="20" />
                        </div>
                      )}
                    </div>
                    <div className="rounded-2xl bg-miolo px-3 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
                      <p className="text-sm font-semibold text-muted">Padrão</p>
                      {puxa || parseNum(prog.padraoBase || "") > 0 ? (
                        <p className="mt-1 font-display text-3xl leading-none tabular-nums">{padrao || "—"}</p>
                      ) : (
                        <div className="mt-2" data-bloco="">
                          <CampoNumero valor={padraoCampo} onChange={setPadraoCampo} placeholder="15,09" decimal />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="min-w-0">
                      <span className="mb-1 block text-sm font-semibold text-muted">Número</span>
                      <ListaSelect
                        value={numeroEscolhido}
                        onChange={setNumeroEscolhido}
                        options={[
                          { value: "", label: "—" },
                          ...(() => {
                            const doProduto = prog.produtoId
                              ? (produtos.find((item) => item.id === prog.produtoId)?.caixas ?? []).map((item) => item.numero)
                              : [];
                            const base = doProduto.length ? doProduto : [...NUMEROS_MATRIZ];
                            const lista = numeroEscolhido && !base.includes(numeroEscolhido) ? [...base, numeroEscolhido] : base;
                            return [...lista].sort((a, b) => {
                              const ia = NUMEROS_MATRIZ.indexOf(a as (typeof NUMEROS_MATRIZ)[number]);
                              const ib = NUMEROS_MATRIZ.indexOf(b as (typeof NUMEROS_MATRIZ)[number]);
                              return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
                            }).map((item) => ({ value: item, label: item }));
                          })(),
                        ]}
                      />
                    </label>
                    <label className="min-w-0">
                      <span className="mb-1 block text-sm font-semibold text-muted">Matrizes</span>
                      {!prog.produtoId && parseNum(prog.padraoBase || "") > 0 ? (
                        <div data-bloco="">
                          <CampoNumero valor={moldesCampo} onChange={setMoldesCampo} placeholder="1" />
                        </div>
                      ) : (
                        <ListaSelect
                          value={moldesCampo}
                          onChange={(valor) => {
                            setMoldesCampo(valor);
                            const linhas = versoesDaQuantidade(produtos, prog.produtoId || "", valor);
                            if (!linhas.some((item) => String(item.versao) === versaoCampo)) setVersaoCampo(String(linhas[0]?.versao || 1));
                          }}
                          options={[
                            { value: "", label: "—" },
                            ...(() => {
                              const atual = modalNum.editId ? prog.numeros.find((item) => item.id === modalNum.editId) : undefined;
                              const base = valoresVisiveis(produtos, prog.produtoId || "", atual?.padrao || padraoCampo);
                              const qtd = Math.round(parseNum(moldesCampo));
                              const lista = qtd > 0 && !base.some((linha) => linha.qtd === qtd) ? [...base, { qtd, padrao: atual?.padrao || "", versao: 1 }] : base;
                              const vistas = new Set<number>();
                              return [...lista].sort((a, b) => a.qtd - b.qtd).flatMap((linha) => {
                                if (vistas.has(linha.qtd)) return [];
                                vistas.add(linha.qtd);
                                return [{ value: String(linha.qtd), label: String(linha.qtd) }];
                              });
                            })(),
                          ]}
                        />
                      )}
                    </label>
                    <label className="min-w-0">
                      <span className="mb-1 block text-sm font-semibold text-muted">Total de pares</span>
                      <div data-bloco="">
                        <CampoNumero valor={paresCampo} onChange={setParesCampo} placeholder="160" />
                      </div>
                    </label>
                  </div>
                  {(() => {
                    const versoes = versoesDaQuantidade(produtos, prog.produtoId || "", moldesCampo);
                    if (versoes.length < 2) return null;
                    return (
                      <label>
                        <span className="mb-1 block text-sm font-semibold text-muted">Versão</span>
                        <ListaSelect
                          value={versaoCampo}
                          onChange={setVersaoCampo}
                          options={versoes.map((item) => ({ value: String(item.versao), label: rotuloVersao({ ...item, apelido: item.apelido || nomesVersao[String(item.versao)] }) }))}
                        />
                      </label>
                    );
                  })()}
                  {aviso ? <p className="text-sm font-semibold text-no">{aviso}</p> : null}
                </div>
              );
            })()}
            <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
              <button type="button" onClick={() => setModalNum(null)} className="h-12 rounded-2xl bg-no font-semibold text-no-ink">Cancelar</button>
              <button type="submit" className="h-12 rounded-2xl bg-ok font-semibold text-ok-ink">Salvar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
