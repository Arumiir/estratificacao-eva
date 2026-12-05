import { lazy, Suspense, useEffect, useRef, useState, type MutableRefObject } from "react";
import { cx, paresDasEntradas, percentualPerda, textoPercentual } from "@/components/comum";
import { ListaSelect } from "@/components/lista-select";
import { InstallPrompt } from "@/components/install-prompt";
import { UpdateNotice } from "@/components/update-notice";
import { Boxes, ChevronLeft, ChevronDown, ClipboardList, Clock, Columns2, House, ImageDown, Layers, LayoutDashboard, Menu, Moon, Settings, Sun, Sunset, TriangleAlert } from "lucide-react";
import {
  MAQUINAS_PISO,
  ladosAtivos,
  maquinaBase,
  normalizarAtivos,
  variantesDe,
  PROBLEMS,
  SIDE_LABEL,
  SIDES,
  STATIONS,
  activeMatrix,
  aplicarMatriz,
  apontamentoBloqueado,
  coresDaMaquina,
  corViva,
  describeMatrix,
  dentroDaJanela,
  emptyConfig,
  formatDateBR,
  inShift,
  loadState,
  machineHasMatrices,
  numeroLimpo,
  NUMEROS_MATRIZ,
  referenciaLimpa,
  REFERENCIAS_MATRIZ,
  mergeOutros,
  mergeCores,
  mergeFechamentos,
  mergeProducao,
  outroVivo,
  mergeSharedEntries,
  pad2,
  podeAlterarApontamento,
  saveState,
  shiftEntries,
  stationKey,
  todayISO,
  diaDasHoras,
  diaDeHoje,
  sabadoDestaSemana,
  turnoPeloRelogio,
  diaOperacional,
  matrizUnicaNoDia,
  NOITE_DOMINGO,
  SABADO_DA_NOITE,
  TURNO_LABEL,
  type Turno,
  diaDoApontamento,
  gradeHasNumbers,
  type Entry,
  type Cor,
  type Fechamento,
  type ProducaoPares,
  type MachineId,
  type MaquinaPiso,
  type ModeloSalvo,
  type OutroMatriz,
  type Side,
  type State,
  type StationConfig,
} from "@/lib/perdas";
import { assinaturaCatalogo, definirProdutoDaMaquina, juntarCatalogo, lerCatalogoLocal, salvarCatalogoLocal, type CatalogoSync, type ProdutoCatalogo } from "@/lib/catalogo-sync";
import { enviarPlanilha, pullApontamentos, pullCatalogo, pullHoras, pushApontamentos } from "@/lib/apontamentos.functions";
import { AvisoSair, campoInicial, tecladoAberto, useFecharTeclado, type Campo } from "@/components/teclado";
import { juntarHoras, lerHorasLocal, salvarHorasLocal, type HorasDia } from "@/lib/horas-sync";

type Papel = "preparador" | "lider";
const SheetScreen = lazy(() => import("@/components/painel").then((mod) => ({ default: mod.SheetScreen })));
const FechamentoTurno = lazy(() => import("@/components/fechamento").then((mod) => ({ default: mod.FechamentoTurno })));
const AcompanhamentoHoras = lazy(() => import("@/components/AcompanhamentoHoras").then((mod) => ({ default: mod.AcompanhamentoHoras })));

type Sessao = { papel: Papel; turno: Turno | null };

const SESSAO_KEY = "estratificacao-sessao-v3";

function turnoDaSessao(value: unknown, papel: Papel): Turno | null {
  if (value === "1" || value === "2" || value === "3") return value;
  return papel === "preparador" ? "1" : null;
}

function loadSessao(): Sessao | null {
  try {
    const raw = localStorage.getItem(SESSAO_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    const row = data as { papel?: unknown; turno?: unknown };
    if (row.papel !== "preparador" && row.papel !== "lider") return null;
    return { papel: row.papel, turno: turnoDaSessao(row.turno, row.papel) };
  } catch {
    return null;
  }
}

function saveSessao(sessao: Sessao | null) {
  try {
    if (sessao) localStorage.setItem(SESSAO_KEY, JSON.stringify(sessao));
    else localStorage.removeItem(SESSAO_KEY);
  } catch {
    /* a sessão vale só neste aparelho */
  }
}

type Screen =
  | { kind: "papel" }
  | { kind: "turnos" }
  | { kind: "machines" }
  | { kind: "modelo"; machine: MaquinaPiso }
  | { kind: "ask"; machine: MachineId }
  | { kind: "cor"; machine: MachineId }
  | { kind: "troca-cor"; machine: MachineId; corId: string }
  | { kind: "matrices"; machine: MachineId; corId?: string; diaria?: boolean; escolher?: boolean }
  | { kind: "hub"; machine: MachineId }
  | { kind: "producao"; machine: MachineId }
  | { kind: "stations"; machine: MachineId; corId?: string; lado?: number }
  | { kind: "outros"; machine: MachineId }
  | { kind: "side"; machine: MachineId; station: number; outroId?: string; corId?: string }
  | { kind: "problems"; machine: MachineId; station: number; side: Side; outroId?: string; corId?: string }
  | { kind: "sheet"; machine: MachineId | null }
  | { kind: "fechamento" }
  | { kind: "horas" }
  | { kind: "produtos" }
  | { kind: "lados" }
  | { kind: "config" }
  | { kind: "menu" };

type Banner = {
  id: number;
  text: string;
  undo?: () => void;
};


const EXCEL_KEY = "estratificacao-excel-enviados";

function loadExcelSent() {
  try {
    const raw = localStorage.getItem(EXCEL_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(ids)) return new Set<string>();
    return new Set(ids.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set<string>();
  }
}

function mesmasEntradas(proximas: Entry[], atuais: Entry[]) {
  if (proximas.length !== atuais.length) return false;
  const porId = new Map(atuais.map((entry) => [entry.id, entry]));
  return proximas.every((entry) => {
    const outra = porId.get(entry.id);
    return (
      outra !== undefined &&
      outra.matrizNumero === entry.matrizNumero &&
      outra.matrizRel === entry.matrizRel &&
      outra.problem === entry.problem &&
      outra.at === entry.at &&
      outra.corId === entry.corId &&
      outra.corNome === entry.corNome
    );
  });
}

const seloVisto = new Map<string, string>();

async function puxarDia(date: string) {
  let falha: unknown;
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    try {
      const remote = await pullApontamentos({ data: { date, selo: seloVisto.get(date) ?? "" } });
      return remote;
    } catch (error) {
      falha = error;
      await new Promise((resolve) => window.setTimeout(resolve, 1200 * (tentativa + 1)));
    }
  }
  throw falha;
}

function novoId() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (digito) => {
    const valor = Number(digito);
    return (valor ^ (Math.floor(Math.random() * 16) & (15 >> (valor / 4)))).toString(16);
  });
}

function enxugar(state: State): State {
  const limite = sabadoDestaSemana();
  const entries = state.entries.filter((entry) => entry.date >= limite);
  const producao = (state.producao ?? []).filter((item) => item.date >= limite);
  const outros = state.outros.filter((item) => item.date >= limite);
  const cores = state.cores.filter((item) => item.date >= limite);
  const fechamentos = (state.fechamentos ?? []).filter((item) => item.date >= limite);
  if (
    entries.length === state.entries.length &&
    producao.length === (state.producao ?? []).length &&
    outros.length === state.outros.length &&
    cores.length === state.cores.length &&
    fechamentos.length === (state.fechamentos ?? []).length
  ) {
    return state;
  }
  return { ...state, entries, producao, outros, cores, fechamentos };
}

function versaoHoras(dia: HorasDia | null) {
  if (!dia) return "0";
  let marcas = dia.em;
  for (const maquina of dia.maquinas) {
    marcas += maquina.obsEm || 0;
    for (const programa of maquina.programas ?? []) {
      marcas += programa.em || 0;
      for (const numero of programa.numeros ?? []) {
        marcas += numero.em || 0;
        for (const caixa of numero.caixas ?? []) marcas += caixa?.em || 0;
      }
    }
  }
  return `${dia.date}:${marcas}`;
}

function usePerdas() {
  const [state, setState] = useState<State | null>(null);
  const [cloud, setCloud] = useState<boolean | null>(null);
  const ref = useRef<State | null>(null);

  useEffect(() => {
    const bruto = loadState();
    const loaded = enxugar({
      ...bruto,
      entries: bruto.entries.map((entry) => {
        if (entry.turno !== "3") return entry;
        if (entry.date === NOITE_DOMINGO) return { ...entry, date: SABADO_DA_NOITE };
        if (!entry.at) return entry;
        const dia = diaOperacional("3", entry.at);
        return dia && dia !== entry.date ? { ...entry, date: dia } : entry;
      }),
      outros: mergeOutros(
        [],
        bruto.outros.map((item) => (item.turno === "3" && item.date === NOITE_DOMINGO ? { ...item, date: SABADO_DA_NOITE } : item)),
      ),
      cores: mergeCores(
        [],
        bruto.cores.map((item) => (item.turno === "3" && item.date === NOITE_DOMINGO ? { ...item, date: SABADO_DA_NOITE } : item)),
      ),
      fechamentos: mergeFechamentos(
        [],
        (bruto.fechamentos ?? []).map((item) =>
          item.turno === "3" && item.date === NOITE_DOMINGO
            ? { ...item, date: SABADO_DA_NOITE, id: `${SABADO_DA_NOITE}|${item.turno}|${item.machine}` }
            : item,
        ),
      ),
      producao: mergeProducao(
        [],
        (bruto.producao ?? []).map((item) =>
          item.turno === "3" && item.date === NOITE_DOMINGO
            ? { ...item, date: SABADO_DA_NOITE, id: `${SABADO_DA_NOITE}|${item.turno}|${item.machine}|${item.numero}` }
            : item,
        ),
      ),
    });
    ref.current = loaded;
    setState(loaded);
  }, []);

  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => saveState(enxugar(state)), 700);
    return () => window.clearTimeout(timer);
  }, [state]);

  const synced = useRef<Set<string> | null>(null);
  const lastEntries = useRef<State["entries"] | null>(null);
  const lastOutros = useRef("");
  const lastCores = useRef("");
  const lastFechamentos = useRef("");
  const lastProducao = useRef("");
  const lastModelosEm = useRef(0);
  const held = useRef<Set<string>>(new Set());
  const pendingRemoved = useRef<Map<string, Entry>>(new Map());
  const revives = useRef<Set<string>>(new Set());
  const booted = useRef(false);
  const [ligado, setLigado] = useState(false);
  const dirtyGrades = useRef<Set<string>>(new Set());
  const gradesGen = useRef(0);
  const excelSent = useRef<Set<string>>(loadExcelSent());
  const excelQueue = useRef<Array<{ entry: Entry; solas: 1 | -1 }>>([]);
  const excelBusy = useRef(false);
  const envioTimer = useRef<number | null>(null);
  const puxando = useRef(false);

  function reconhecerLocal(atual: State) {
    const known = synced.current ?? new Set<string>();
    synced.current = known;
    for (const entry of atual.entries) known.add(entry.id);
    lastEntries.current = atual.entries;
    lastOutros.current = JSON.stringify(atual.outros.filter((item) => item.date === atual.date));
    lastCores.current = JSON.stringify(atual.cores.filter((item) => item.date === atual.date));
    lastFechamentos.current = JSON.stringify((atual.fechamentos ?? []).filter((item) => item.date === atual.date));
    lastProducao.current = JSON.stringify(atual.producao ?? []);
    lastModelosEm.current = atual.modelosEm;
    booted.current = true;
    setLigado(true);
  }

  function storeExcelSent() {
    const ids = [...excelSent.current].slice(-4000);
    try {
      localStorage.setItem(EXCEL_KEY, JSON.stringify(ids));
    } catch {
      /* segue a fila nesta sessão */
    }
  }

  async function pumpExcel() {
    if (excelBusy.current) return;
    excelBusy.current = true;
    let pause = false;
    try {
      while (excelQueue.current.length > 0) {
        const job = excelQueue.current[0];
        if (!job) break;
        const result = await enviarPlanilha({ data: { entry: job.entry, solas: job.solas } });
        if (!result.ok) {
          pause = true;
          break;
        }
        excelQueue.current.shift();
        if (job.solas === 1) excelSent.current.add(job.entry.id);
        else excelSent.current.delete(job.entry.id);
        storeExcelSent();
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
      }
    } catch {
      pause = true;
    }
    excelBusy.current = false;
    if (pause) window.setTimeout(() => void pumpExcel(), 8000);
  }

  function enqueueExcel(entry: Entry, solas: 1 | -1) {
    if (solas === 1 && excelSent.current.has(entry.id)) return;
    if (excelQueue.current.some((job) => job.entry.id === entry.id && job.solas === solas)) return;
    excelQueue.current.push({ entry, solas });
    void pumpExcel();
  }

  function queueRemoval(entry: Entry) {
    const pending = excelQueue.current.findIndex((job) => job.entry.id === entry.id && job.solas === 1);
    if (pending >= 0) {
      excelQueue.current.splice(pending, 1);
      return;
    }
    if (excelSent.current.has(entry.id)) enqueueExcel(entry, -1);
  }

  function resendExcel(entries: Entry[]) {
    for (const entry of entries) excelSent.current.delete(entry.id);
    storeExcelSent();
    for (const entry of entries) enqueueExcel(entry, 1);
    return entries.length;
  }

  useEffect(() => {
    if (!state) return;
    if (!synced.current) synced.current = new Set();
    const known = synced.current;
    const stamped = state.entries.map((entry) =>
      podeAlterarApontamento(entry) ? aplicarMatriz(entry, state) : entry,
    );
    if (stamped.some((entry, index) => entry !== state.entries[index])) {
      for (const entry of stamped) {
        const before = state.entries.find((item) => item.id === entry.id);
        if (before && before !== entry) known.delete(entry.id);
      }
      const next = { ...state, entries: stamped };
      ref.current = next;
      setState(next);
      return;
    }
    const previous = lastEntries.current;
    lastEntries.current = state.entries;
    const upserts = state.entries.filter((entry) => !known.has(entry.id) && !held.current.has(entry.id));
    const removedNow = (previous ?? []).filter((entry) => !state.entries.some((item) => item.id === entry.id));
    for (const entry of removedNow) {
      held.current.add(entry.id);
      pendingRemoved.current.set(entry.id, entry);
      revives.current.delete(entry.id);
    }
    const removed = [...pendingRemoved.current.values()];
    const reviveIds = [...revives.current];
    const grades: Record<string, StationConfig> = {};
    for (const key of dirtyGrades.current) {
      const config = state.stations[key];
      if (config && gradeHasNumbers(config)) grades[key] = config;
    }
    const outros = state.outros.filter((item) => item.date === state.date);
    const cores = state.cores.filter((item) => item.date === state.date);
    const fechamentos = (state.fechamentos ?? []).filter((item) => item.date === state.date);
    const producao = state.producao ?? [];
    const outrosMudou = JSON.stringify(outros) !== lastOutros.current;
    const coresMudou = JSON.stringify(cores) !== lastCores.current;
    const fechamentosMudou = JSON.stringify(fechamentos) !== lastFechamentos.current;
    const producaoMudou = JSON.stringify(producao) !== lastProducao.current;
    const modelosMudou = state.modelosEm > lastModelosEm.current;
    if (upserts.length === 0 && removed.length === 0 && Object.keys(grades).length === 0 && !outrosMudou && !coresMudou && !fechamentosMudou && !producaoMudou && !modelosMudou) {
      return;
    }
    if (!booted.current && removed.length === 0 && reviveIds.length === 0) return;
    const sentGrades = Object.keys(grades);
    const gen = gradesGen.current;
    const sentRevives = reviveIds;
    const modeloEnviado = modelosMudou ? { v: 2 as const, ativos: state.modelos, salvoEm: state.modelosEm } : null;
    const pacote = {
      upserts: booted.current ? upserts : [],
      removed,
      grades: booted.current ? grades : {},
      date: state.date,
      outros: booted.current && outrosMudou ? outros : [],
      cores: booted.current && coresMudou ? cores : [],
      fechamentos: booted.current && fechamentosMudou ? fechamentos : [],
      producao: booted.current && producaoMudou ? producao : [],
      revives: sentRevives,
      modelos: booted.current ? modeloEnviado : null,
    };
    if (envioTimer.current) window.clearTimeout(envioTimer.current);
    envioTimer.current = window.setTimeout(() => {
      envioTimer.current = null;
      void pushApontamentos({ data: pacote })
        .then((result) => {
          setCloud(result.cloud);
          if (booted.current) {
            for (const entry of upserts) known.add(entry.id);
            if (outrosMudou) lastOutros.current = JSON.stringify(outros);
            if (coresMudou) lastCores.current = JSON.stringify(cores);
            if (fechamentosMudou) lastFechamentos.current = JSON.stringify(fechamentos);
            if (producaoMudou) lastProducao.current = JSON.stringify(producao);
            if (modeloEnviado) lastModelosEm.current = modeloEnviado.salvoEm;
          }
          for (const id of sentRevives) revives.current.delete(id);
          if (gradesGen.current !== gen) return;
          for (const key of sentGrades) dirtyGrades.current.delete(key);
        })
        .catch(() => setCloud(false));
    }, 350);
  }, [state, ligado]);

  function takeRemote(
    current: State,
    remote: { entries: Entry[]; removed: string[]; grades?: Record<string, StationConfig>; outros?: OutroMatriz[]; cores?: Cor[]; fechamentos?: Fechamento[]; producao?: ProducaoPares[]; modelos?: ModeloSalvo | null },
  ) {
    for (const id of remote.removed) {
      held.current.delete(id);
      pendingRemoved.current.delete(id);
      revives.current.delete(id);
    }
    const stations = { ...current.stations };
    let stationsChanged = false;
    for (const [key, config] of Object.entries(remote.grades ?? {})) {
      if (dirtyGrades.current.has(key) || !gradeHasNumbers(config)) continue;
      const localAt = stations[key]?.salvoEm ?? 0;
      const remoteAt = config.salvoEm ?? 0;
      if (localAt > remoteAt) continue;
      if (JSON.stringify(stations[key]) !== JSON.stringify(config)) {
        stations[key] = config;
        stationsChanged = true;
      }
    }
    const merged = mergeSharedEntries(current.entries, remote.entries, remote.removed, current.date).filter(
      (entry) => !held.current.has(entry.id),
    );
    const entries = merged.map((entry) =>
      podeAlterarApontamento(entry) ? aplicarMatriz(entry, { ...current, stations }) : entry,
    );
    if (!synced.current) synced.current = new Set();
    const veioDoBanco = new Set(remote.entries.map((entry) => entry.id));
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry) continue;
      if (!veioDoBanco.has(entry.id)) continue;
      if (entry === merged[index]) synced.current.add(entry.id);
      else synced.current.delete(entry.id);
    }
    for (const id of remote.removed) synced.current.delete(id);
    const sameEntries = mesmasEntradas(entries, current.entries);
    const outros = mergeOutros(current.outros, remote.outros ?? []);
    const cores = mergeCores(current.cores, remote.cores ?? []);
    const fechamentos = mergeFechamentos(current.fechamentos ?? [], remote.fechamentos ?? []);
    const producao = mergeProducao(current.producao ?? [], remote.producao ?? []);
    const outrosIguais = JSON.stringify(outros) === JSON.stringify(current.outros);
    const coresIguais = JSON.stringify(cores) === JSON.stringify(current.cores);
    const fechamentosIguais = JSON.stringify(fechamentos) === JSON.stringify(current.fechamentos);
    const producaoIgual = JSON.stringify(producao) === JSON.stringify(current.producao ?? []);
    const modelosNovos = remote.modelos && remote.modelos.salvoEm > current.modelosEm ? remote.modelos : null;
    if (modelosNovos) lastModelosEm.current = modelosNovos.salvoEm;
    if (!stationsChanged && sameEntries && outrosIguais && coresIguais && fechamentosIguais && producaoIgual && !modelosNovos) return current;
    return {
      ...current,
      stations,
      entries,
      outros,
      cores,
      fechamentos,
      producao,
      ...(modelosNovos ? { modelos: modelosNovos.ativos, modelosV: 2 as const, modelosEm: modelosNovos.salvoEm } : {}),
    };
  }

  async function enviarPendentes() {
    const current = ref.current;
    const known = synced.current;
    if (!current || !known || !booted.current) return false;
    const upserts = current.entries.filter((entry) => !known.has(entry.id) && !held.current.has(entry.id));
    const removed = [...pendingRemoved.current.values()];
    const reviveIds = [...revives.current];
    const outros = current.outros.filter((item) => item.date === current.date);
    const cores = current.cores.filter((item) => item.date === current.date);
    const fechamentos = (current.fechamentos ?? []).filter((item) => item.date === current.date);
    const producao = current.producao ?? [];
    const outrosMudou = JSON.stringify(outros) !== lastOutros.current;
    const coresMudou = JSON.stringify(cores) !== lastCores.current;
    const fechamentosMudou = JSON.stringify(fechamentos) !== lastFechamentos.current;
    const producaoMudou = JSON.stringify(producao) !== lastProducao.current;
    const modelosMudou = current.modelosEm > lastModelosEm.current;
    if (upserts.length === 0 && removed.length === 0 && reviveIds.length === 0 && !outrosMudou && !coresMudou && !fechamentosMudou && !producaoMudou && !modelosMudou) return false;
    const modeloEnviado = modelosMudou ? { v: 2 as const, ativos: current.modelos, salvoEm: current.modelosEm } : null;
    const result = await pushApontamentos({
      data: {
        upserts,
        removed,
        revives: reviveIds,
        date: current.date,
        outros: outrosMudou ? outros : [],
        cores: coresMudou ? cores : [],
        fechamentos: fechamentosMudou ? fechamentos : [],
        producao: producaoMudou ? producao : [],
        modelos: modeloEnviado,
      },
    });
    setCloud(result.cloud);
    for (const entry of upserts) known.add(entry.id);
    for (const id of reviveIds) revives.current.delete(id);
    if (outrosMudou) lastOutros.current = JSON.stringify(outros);
    if (coresMudou) lastCores.current = JSON.stringify(cores);
    if (fechamentosMudou) lastFechamentos.current = JSON.stringify(fechamentos);
    if (producaoMudou) lastProducao.current = JSON.stringify(producao);
    if (modeloEnviado) lastModelosEm.current = modeloEnviado.salvoEm;
    return true;
  }

  async function refresh() {
    if (puxando.current) return false;
    const started = ref.current;
    if (!started) return false;
    puxando.current = true;
    const gen = gradesGen.current;
    try {
      try {
        await enviarPendentes();
      } catch {
        setCloud(false);
      }
      const remote = await puxarDia(started.date);
      const current = ref.current;
      if (!current || current.date !== started.date || gradesGen.current !== gen) return true;
      setCloud(remote.cloud);
      if (!booted.current) {
        booted.current = true;
        setLigado(true);
      }
      if (remote.igual) {
        if (remote.selo) seloVisto.set(started.date, remote.selo);
        return true;
      }
      try {
        const next = enxugar(takeRemote(current, remote));
        if (next === current) {
          if (remote.selo) seloVisto.set(started.date, remote.selo);
          return true;
        }
        ref.current = next;
        lastEntries.current = next.entries;
        setState(next);
        if (remote.selo) seloVisto.set(started.date, remote.selo);
      } catch {
        /* o servidor respondeu; um dado local ruim não apaga o sinal */
      }
      return true;
    } finally {
      puxando.current = false;
    }
  }

  useEffect(() => {
    if (!state) return;
    const id = window.setInterval(() => {
      void enviarPendentes().catch(() => setCloud(false));
    }, 60000);
    return () => window.clearInterval(id);
  }, [Boolean(state)]);

  useEffect(() => {
    if (!state || booted.current) return;
    reconhecerLocal(state);
  }, [state]);

  function commit(recipe: (current: State) => State) {
    if (!ref.current) return;
    const next = recipe(ref.current);
    ref.current = next;
    setState(next);
  }

  function markGrades(keys: string[]) {
    gradesGen.current += 1;
    for (const key of keys) dirtyGrades.current.add(key);
  }

  function releaseHold(ids: string[]) {
    for (const id of ids) {
      held.current.delete(id);
      pendingRemoved.current.delete(id);
      revives.current.add(id);
    }
  }

  function holdRemovals(entries: Entry[]) {
    for (const entry of entries) {
      held.current.add(entry.id);
      pendingRemoved.current.set(entry.id, entry);
      revives.current.delete(entry.id);
    }
  }

  return { state, commit, read: () => ref.current, refresh, cloud, resendExcel, releaseHold, markGrades, holdRemovals };
}

function destinoDaMaquina(current: State, machine: MachineId): Screen {
  return machineHasMatrices(current, machine) ? { kind: "stations", machine } : { kind: "ask", machine };
}

function screenKey(screen: Screen): string {
  switch (screen.kind) {
    case "papel":
      return "papel";
    case "turnos":
      return "turnos";
    case "machines":
      return "machines";
    case "modelo":
      return `modelo-${screen.machine}`;
    case "ask":
      return `ask-${screen.machine}`;
    case "cor":
      return `cor-${screen.machine}`;
    case "troca-cor":
      return `troca-cor-${screen.machine}-${screen.corId}`;
    case "matrices":
      return `matrices-${screen.machine}-${screen.corId ?? ""}-${screen.diaria ? "dia" : ""}-${screen.escolher ? "produto" : ""}`;
    case "hub":
      return `hub-${screen.machine}`;
    case "producao":
      return `producao-${screen.machine}`;
    case "stations":
      return `stations-${screen.machine}-${screen.corId ?? ""}-${screen.lado ?? ""}`;
    case "outros":
      return `outros-${screen.machine}`;
    case "side":
      return `side-${screen.machine}-${screen.station}-${screen.outroId ?? ""}`;
    case "problems":
      return `problems-${screen.machine}-${screen.outroId || screen.station}-${screen.side}-${screen.corId ?? ""}`;
    case "sheet":
      return `sheet-${screen.machine ?? "all"}`;
    case "fechamento":
      return "fechamento";
    case "horas":
      return "horas";
    case "produtos":
      return "produtos";
    case "lados":
      return "lados";
    case "config":
      return "config";
    case "menu":
      return "menu";
  }
}

function machineFrom(screen: Screen): MachineId | null {
  if (
    screen.kind === "papel" ||
    screen.kind === "turnos" ||
    screen.kind === "machines" ||
    screen.kind === "fechamento" ||
    screen.kind === "horas" ||
    screen.kind === "produtos" ||
    screen.kind === "lados" ||
    screen.kind === "config" ||
    screen.kind === "menu"
  ) {
    return null;
  }
  return screen.machine;
}

export function EstratificacaoApp() {
  const { state, commit, read, refresh, cloud, releaseHold, markGrades, holdRemovals } = usePerdas();
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [sessaoReady, setSessaoReady] = useState(false);
  const [stack, setStack] = useState<Screen[]>([{ kind: "papel" }]);
  const [dir, setDir] = useState<"forward" | "back">("forward");
  const [banner, setBanner] = useState<Banner | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [rolou, setRolou] = useState(false);
  const stackRef = useRef<Screen[]>([{ kind: "papel" }]);
  const homeRef = useRef<Screen>({ kind: "papel" });
  const depthRef = useRef(1);
  const skipPopRef = useRef(0);
  const bloqueioRef = useRef<(() => void) | null>(null);
  const pendenteRef = useRef<(() => void) | null>(null);
  const desfazerRef = useRef<(() => void) | null>(null);
  const voltarTelaRef = useRef<() => void>(() => {});
  const horasDentro = useRef<(() => boolean) | null>(null);
  const [pelasHoras, setPelasHoras] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [hubAlvo, setHubAlvo] = useState<MachineId | null>(null);
  const [painelConfig, setPainelConfig] = useState<null | "lados" | "produtos">(null);
  const [horasDia, setHorasDia] = useState<HorasDia | null>(null);
  const [catalogoRemoto, setCatalogoRemoto] = useState<CatalogoSync | null>(null);
  const horasRef = useRef<HorasDia | null>(null);
  const screen = stack[stack.length - 1] ?? { kind: "turnos" as const };
  const key = screenKey(screen);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const puxandoTudo = useRef(false);
  const catalogoRemotoRef = useRef<CatalogoSync | null>(null);

  async function trazerCatalogo() {
    const remoto = await pullCatalogo({ data: { ok: true } });
    if (!remoto.catalogo) return;
    const junto = juntarCatalogo(lerCatalogoLocal(), remoto.catalogo);
    salvarCatalogoLocal(junto);
    if (catalogoRemotoRef.current && assinaturaCatalogo(catalogoRemotoRef.current) === assinaturaCatalogo(junto)) return;
    catalogoRemotoRef.current = junto;
    setCatalogoRemoto(junto);
  }

  useEffect(() => {
    if (!state) return;
    let vivo = true;
    async function puxarTudo() {
      if (puxandoTudo.current) return;
      puxandoTudo.current = true;
      try {
        const ok = await refreshRef.current();
        if (!vivo) return;
        if (ok) {
          const remote = await pullHoras({ data: { date: diaDasHoras() } });
          if (vivo && remote.horas) {
            const junto = juntarHoras(horasRef.current, remote.horas);
            if (junto) {
              horasRef.current = junto;
              salvarHorasLocal(junto);
              setHorasDia(junto);
            }
          }
        }
        if (vivo) await trazerCatalogo();
      } catch {
        /* fica com o que já está no celular */
      } finally {
        puxandoTudo.current = false;
      }
    }
    void puxarTudo();
    const id = window.setInterval(() => void puxarTudo(), 10 * 60 * 1000);
    return () => {
      vivo = false;
      window.clearInterval(id);
    };
  }, [state?.date]);

  useEffect(() => {
    if (!state || screen.kind !== "fechamento") return;
    let vivo = true;
    async function buscar() {
      if (puxandoTudo.current) return;
      puxandoTudo.current = true;
      try {
        const ok = await refreshRef.current();
        if (!vivo || !ok) return;
        const remote = await pullHoras({ data: { date: diaDasHoras() } });
        if (!vivo || !remote.horas) return;
        const junto = juntarHoras(horasRef.current, remote.horas);
        if (!junto) return;
        horasRef.current = junto;
        salvarHorasLocal(junto);
        setHorasDia(junto);
      } catch {
        /* fica com o que já está no celular */
      } finally {
        puxandoTudo.current = false;
      }
    }
    void buscar();
    return () => {
      vivo = false;
    };
  }, [screen.kind, state?.date]);

  useEffect(() => {
    if (screen.kind !== "horas") return;
    let vivo = true;
    const buscar = () => {
      void trazerCatalogo().catch(() => undefined);
      if (!vivo) return;
    };
    buscar();
    const id = window.setInterval(buscar, 15_000);
    return () => {
      vivo = false;
      window.clearInterval(id);
    };
  }, [screen.kind]);

  useEffect(() => {
    setPelasHoras(localStorage.getItem("producao_pelas_horas") === "1");
  }, []);

  function alternarProducaoHoras() {
    setPelasHoras((atual) => {
      const proximo = !atual;
      localStorage.setItem("producao_pelas_horas", proximo ? "1" : "0");
      return proximo;
    });
  }

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const medir = () => setRolou(el.scrollTop > 420);
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    return () => el.removeEventListener("scroll", medir);
  }, [key]);

  function stampDepth(depth: number) {
    const current = window.history.state;
    const base = current && typeof current === "object" ? { ...current } : {};
    return { ...base, perdasDepth: depth };
  }

  useEffect(() => {
    const current = window.history.state;
    const marked = current && typeof current === "object" ? { ...current } : {};
    if (typeof marked.perdasDepth !== "number") {
      window.history.replaceState({ ...marked, perdasDepth: 1 }, "");
      depthRef.current = 1;
    } else {
      depthRef.current = marked.perdasDepth;
    }
    function onPop() {
      if (skipPopRef.current > 0) {
        skipPopRef.current -= 1;
        return;
      }
      window.history.pushState(stampDepth(depthRef.current), "");
      voltarTelaRef.current();
    }
    window.addEventListener("popstate", onPop);
    window.history.pushState(stampDepth(depthRef.current), "");
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    function bloquear(event: Event) {
      const alvo = event.target;
      if (alvo instanceof HTMLElement && alvo.closest("input, textarea")) return;
      event.preventDefault();
    }
    document.addEventListener("copy", bloquear);
    document.addEventListener("cut", bloquear);
    document.addEventListener("contextmenu", bloquear);
    return () => {
      document.removeEventListener("copy", bloquear);
      document.removeEventListener("cut", bloquear);
      document.removeEventListener("contextmenu", bloquear);
    };
  }, []);

  useEffect(() => {
    const saved = loadSessao();
    const home: Screen =
      saved?.papel === "preparador"
        ? { kind: "machines" }
        : saved?.papel === "lider"
          ? { kind: "sheet", machine: null }
          : { kind: "papel" };
    homeRef.current = home;
    stackRef.current = [home];
    setStack([home]);
    setSessao(saved);
    setSessaoReady(true);
    depthRef.current = 1;
    window.history.replaceState(stampDepth(1), "");
  }, []);

  useEffect(() => {
    if (!sessaoReady || !state || sessao?.papel === "lider") return;
    function snapToToday() {
      const turno = sessao?.papel === "preparador" ? (sessao.turno ?? "1") : turnoPeloRelogio();
      const today = diaOperacional(turno);
      commit((current) => (current.date === today ? current : { ...current, date: today }));
    }
    snapToToday();
    function onVisible() {
      if (document.visibilityState === "visible") snapToToday();
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", snapToToday);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", snapToToday);
    };
  }, [sessaoReady, sessao?.papel, sessao?.turno, Boolean(state)]);

  useEffect(() => {
    if (sessao?.papel !== "preparador") return;
    function snapTurno() {
      const turno = sessao?.turno ?? "1";
      commit((current) => (current.turno === turno ? current : { ...current, turno }));
    }
    snapTurno();
    function onVisible() {
      if (document.visibilityState === "visible") snapTurno();
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", snapTurno);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", snapTurno);
    };
  }, [sessao?.papel, sessao?.turno]);

  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [key]);

  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(null), 4200);
    return () => window.clearTimeout(timer);
  }, [banner]);

  function push(next: Screen) {
    const stackNext = [...stackRef.current, next];
    stackRef.current = stackNext;
    depthRef.current = stackNext.length;
    setDir("forward");
    setStack(stackNext);
    window.history.pushState(stampDepth(stackNext.length), "");
  }

  function confirmarSaida() {
    const acao = pendenteRef.current;
    pendenteRef.current = null;
    desfazerRef.current = null;
    bloqueioRef.current = null;
    acao?.();
  }

  function ficarNaTela() {
    pendenteRef.current = null;
    const desfazer = desfazerRef.current;
    desfazerRef.current = null;
    if (!desfazer) return;
    skipPopRef.current += 1;
    desfazer();
  }

  function voltarAoSalvar(destino: "stations" | "side") {
    const atual = stackRef.current;
    const topo = atual[atual.length - 1];
    if (!topo || topo.kind !== "problems") return;
    bloqueioRef.current = null;
    let indice = -1;
    for (let i = atual.length - 1; i >= 0; i -= 1) {
      if (atual[i]?.kind === destino) {
        indice = i;
        break;
      }
    }
    if (indice >= 0 && indice < atual.length - 1) {
      adoptStack(atual.slice(0, indice + 1));
      return;
    }
    const tela: Screen =
      destino === "side"
        ? { kind: "stations", machine: topo.machine, corId: topo.corId, lado: topo.station }
        : { kind: "stations", machine: topo.machine, corId: topo.corId };
    replaceTop(tela);
  }

  function back() {
    if (menuAberto) {
      setMenuAberto(false);
      return;
    }
    if (painelConfig === "produtos" && horasDentro.current?.()) return;
    if (painelConfig) {
      setPainelConfig(null);
      return;
    }
    if (hubAlvo) {
      setHubAlvo(null);
      return;
    }
    if (tecladoAberto()) {
      tecladoAberto()?.();
      return;
    }
    if (stackRef.current.at(-1)?.kind === "horas" && horasDentro.current?.()) return;
    if (stackRef.current.length <= 1) {
      if (stackRef.current[0]?.kind !== "papel") leavePapel();
      return;
    }
    const ir = () => {
      const next = stackRef.current.slice(0, -1);
      stackRef.current = next.length > 0 ? next : [homeRef.current];
      depthRef.current = stackRef.current.length;
      setDir("back");
      setStack(stackRef.current);
      window.history.replaceState(stampDepth(stackRef.current.length), "");
    };
    if (bloqueioRef.current) {
      desfazerRef.current = null;
      pendenteRef.current = ir;
      bloqueioRef.current();
      return;
    }
    ir();
  }
  voltarTelaRef.current = back;

  function irParaCasa() {
    if (tecladoAberto()) {
      tecladoAberto()?.();
      return;
    }
    leavePapel();
  }

  function abrirMenu() {
    if (tecladoAberto()) {
      tecladoAberto()?.();
      return;
    }
    setMenuAberto((aberto) => !aberto);
    setHubAlvo(null);
  }

  function irDoMenu(destino: Screen) {
    setMenuAberto(false);
    push(destino);
  }

  function replaceTop(next: Screen) {
    const stackNext = [...stackRef.current.slice(0, -1), next];
    stackRef.current = stackNext;
    depthRef.current = stackNext.length;
    setDir("forward");
    setStack(stackNext);
    window.history.replaceState(stampDepth(stackNext.length), "");
  }

  function adoptStack(nextStack: Screen[]) {
    const delta = depthRef.current - nextStack.length;
    stackRef.current = nextStack;
    setStack(nextStack);
    if (delta > 0) {
      skipPopRef.current = delta;
      depthRef.current = nextStack.length;
      window.history.go(-delta);
      return;
    }
    depthRef.current = nextStack.length;
    window.history.replaceState(stampDepth(nextStack.length), "");
  }

  function chooseSessao(next: Sessao) {
    saveSessao(next);
    setSessao(next);
    if (next.papel === "preparador") {
      commit((current) => ({ ...current, turno: next.turno ?? "1" }));
    }
    const home: Screen = next.papel === "lider" ? { kind: "sheet", machine: null } : { kind: "machines" };
    homeRef.current = home;
    stackRef.current = [home];
    depthRef.current = 1;
    setDir("forward");
    setStack([home]);
    window.history.replaceState(stampDepth(1), "");
  }

  function leavePapel() {
    if (tecladoAberto()) {
      tecladoAberto()?.();
      return;
    }
    const sair = () => {
      saveSessao(null);
      setSessao(null);
      const home: Screen = { kind: "papel" };
      homeRef.current = home;
      stackRef.current = [home];
      depthRef.current = 1;
      setDir("back");
      setStack([home]);
      window.history.replaceState(stampDepth(1), "");
    };
    if (bloqueioRef.current) {
      desfazerRef.current = null;
      pendenteRef.current = sair;
      bloqueioRef.current();
      return;
    }
    sair();
  }

  function abrirApontamento(machine: MachineId, station: number, outro?: OutroMatriz) {
    if (!state) return;
    const ambos = outro ? outro.ambos : Boolean(state.stations[stationKey(machine, station)]?.ambos);
    const posto = outro?.station || station;
    if (matrizUnicaNoDia(state.date, ambos)) {
      push({ kind: "problems", machine, station: posto, side: "esq", outroId: outro?.id });
      return;
    }
    if (outro && !outro.ambos) {
      push({ kind: "problems", machine, station: posto, side: outro.side, outroId: outro.id });
      return;
    }
    push({ kind: "side", machine, station: posto, outroId: outro?.id });
  }

  function flash(text: string, undo?: () => void) {
    setBanner({ id: Date.now(), text, undo });
  }

  function restore(entry: Entry) {
    releaseHold([entry.id]);
    commit((current) => {
      if (current.entries.some((item) => item.id === entry.id)) return current;
      return { ...current, entries: [...current.entries, entry] };
    });
  }

  function avisoFechado(entry: Entry) {
    if (apontamentoBloqueado(entry)) return "Turno bloqueado.";
    if (entry.date !== diaDeHoje() && entry.date !== diaOperacional(entry.turno === "1" || entry.turno === "2" || entry.turno === "3" ? entry.turno : "1", entry.at || Date.now())) return "Dia fechado.";
    return "Fora do horário.";
  }

  function removeEntry(id: string, label = "Lançamento apagado") {
    const current = read();
    if (!current) return;
    const entry = current.entries.find((item) => item.id === id);
    if (!entry) return;
    if (!podeAlterarApontamento(entry)) {
      flash(avisoFechado(entry));
      return;
    }
    holdRemovals([entry]);
    commit((s) => ({ ...s, entries: s.entries.filter((item) => item.id !== id) }));
    flash(label, () => restore(entry));
  }

  if (!state || !sessaoReady) return <Loading />;

  const papel = sessao?.papel ?? null;

  const today =
    sessao?.papel === "preparador" ? diaOperacional(sessao.turno ?? "1") : diaDeHoje();
  const offDay = state.date !== today;

  function setDate(date: string) {
    if (!date) return;
    commit((current) => ({ ...current, date }));
  }

  function setTurno(turno: Turno) {
    commit((current) => ({ ...current, turno }));
  }

  function alternarLado(id: MachineId) {
    const atual = read();
    if (!atual) return;
    const base = maquinaBase(id);
    const grupo = [base, ...variantesDe(base)];
    const ligadosAgora = grupo.filter((item) => atual.modelos.includes(item));
    if (atual.modelos.includes(id) && ligadosAgora.length <= 1) {
      flash("Deixe pelo menos uma ligada.");
      return;
    }
    commit((current) => {
      const ligados = new Set(current.modelos);
      if (ligados.has(id)) ligados.delete(id);
      else ligados.add(id);
      return { ...current, modelos: normalizarAtivos(ligados), modelosV: 2, modelosEm: Date.now() };
    });
  }

  function gravarProducao(date: string, machine: MachineId, turno: Turno, valores: Record<string, number>) {
    const salvoEm = Date.now();
    commit((current) => {
      const prefixo = `${date}|${turno}|${machine}|`;
      const restantes = (current.producao ?? []).filter((item) => !item.id.startsWith(prefixo));
      const gravados: ProducaoPares[] = Object.entries(valores).flatMap(([numero, pares]) => {
        const limpo = numeroLimpo(numero);
        if (!limpo) return [];
        return [
          {
            id: `${prefixo}${limpo}`,
            date,
            turno,
            machine,
            numero: limpo,
            pares: Math.max(0, Math.floor(pares)),
            salvoEm,
          },
        ];
      });
      return { ...current, producao: [...restantes, ...gravados] };
    });
  }

  function salvarProducao(machine: MachineId, turno: Turno, valores: Record<string, number>) {
    const atual = read();
    if (!atual) return;
    gravarProducao(atual.date, machine, turno, valores);
  }

  function corrigirProducao(date: string, machine: MachineId, turno: Turno, valores: Record<string, number>) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) return;
    const salvoEm = Date.now();
    commit((current) => {
      const map = new Map((current.producao ?? []).map((item) => [item.id, item]));
      for (const [numero, pares] of Object.entries(valores)) {
        const limpo = numeroLimpo(numero);
        if (!limpo) continue;
        const id = `${date}|${turno}|${machine}|${limpo}`;
        map.set(id, {
          id,
          date,
          turno,
          machine,
          numero: limpo,
          pares: Math.max(0, Math.floor(pares)),
          salvoEm,
        });
      }
      return { ...current, producao: [...map.values()] };
    });
  }

  function lancarCorrecao(sola: {
    date: string;
    turno: Turno;
    machine: MachineId;
    station: number;
    side: Side;
    problem: string;
    matrizNumero: string;
    matrizRel: string;
    outroId: string;
    corId: string;
    corNome: string;
  }) {
    const entry: Entry = { ...sola, id: novoId(), at: Date.now(), autor: "" };
    commit((current) => ({ ...current, entries: [...current.entries, entry] }));
  }

  function apagarCorrecao(id: string) {
    const current = read();
    const entry = current?.entries.find((item) => item.id === id);
    if (!entry) return;
    if (apontamentoBloqueado(entry)) {
      flash("Turno bloqueado.");
      return;
    }
    holdRemovals([entry]);
    commit((s) => ({ ...s, entries: s.entries.filter((item) => item.id !== id) }));
  }

  async function baixarFicha(machine: MachineId) {
    const current = read();
    if (!current) return;
    try {
      const { entregarArquivos, renderFichasDaMaquina } = await import("@/lib/ficha-image");
      const grupos = await renderFichasDaMaquina(current, machine);
      if (grupos.length === 0) {
        flash("Nenhuma ficha nesta máquina.");
        return;
      }
      const base = `perdas-${current.date}-turno-${current.turno}`;
      await entregarArquivos(
        grupos.map((grupo) => {
          const sufixo = grupo.nome ? `-${grupo.nome.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}` : "";
          return { name: `${base}-maquina-${machine}${sufixo}.png`, blob: grupo.blob };
        }),
      );
    } catch {
      flash("Não foi possível gerar a imagem.");
    }
  }

  function openMachine(machine: MachineId) {
    const current = read();
    if (!current) return;
    if ((MAQUINAS_PISO as readonly string[]).includes(machine)) {
      const base = machine as MaquinaPiso;
      const opcoes = ladosAtivos(current.modelos, base);
      if (opcoes.length > 1) {
        push({ kind: "modelo", machine: base });
        return;
      }
      machine = opcoes[0] ?? base;
    }
    if (sessao?.papel === "preparador") {
      setHubAlvo(machine);
      return;
    }
    push(destinoDaMaquina(current, machine));
  }

  function saveGrade(machine: MachineId, configs: StationConfig[], corId = "") {
    const salvoEm = Date.now();
    markGrades(STATIONS.map((station) => stationKey(machine, station)));
    commit((current) => {
      const stations = { ...current.stations };
      const grades: Record<string, StationConfig> = {};
      STATIONS.forEach((station, index) => {
        const config = configs[index];
        if (!config) return;
        const salvo = { ...config, salvoEm };
        grades[String(station)] = salvo;
        if (!corId) stations[stationKey(machine, station)] = salvo;
      });
      if (!corId) return { ...current, stations };
      const primeira = coresDaMaquina(current, machine)[0];
      if (primeira?.id === corId) {
        for (const [station, config] of Object.entries(grades)) {
          stations[stationKey(machine, Number(station))] = config;
        }
      }
      return {
        ...current,
        stations,
        cores: current.cores.map((item) =>
          item.id === corId ? { ...item, grades: { ...item.grades, ...grades }, salvoEm } : item,
        ),
      };
    });
    const topo = stackRef.current[stackRef.current.length - 1];
    if (topo?.kind === "matrices" && sessao?.papel === "preparador") {
      if (topo.diaria) marcarGradeDia(sessao.turno ?? "1", machine);
      back();
      setHubAlvo(machine);
      return;
    }
    const dest: Screen = { kind: "stations", machine, corId: corId || undefined };
    if (sessao?.papel === "preparador") homeRef.current = dest;
    adoptStack([dest]);
  }

  function criarCor(machine: MachineId, nome: string, stations: number[], grades: Record<string, StationConfig>) {
    const limpo = nome.trim().slice(0, 40);
    if (!limpo) {
      flash("Informe o nome da cor.");
      return;
    }
    if (stations.length === 0) {
      flash("Escolha ao menos uma estação.");
      return;
    }
    const cor: Cor = {
      id: novoId(),
      date: todayISO(),
      turno: sessao?.turno ?? read()?.turno ?? "1",
      machine,
      nome: limpo,
      stations,
      grades,
      salvoEm: Date.now(),
    };
    commit((current) => ({ ...current, cores: [...current.cores, cor] }));
    flash(`Cor ${limpo} aberta`);
    const dest: Screen = { kind: "stations", machine, corId: cor.id };
    if (sessao?.papel === "preparador") homeRef.current = dest;
    adoptStack([dest]);
  }

  function renomearCor(corId: string, nome: string) {
    const limpo = nome.trim().slice(0, 40);
    if (!limpo) {
      flash("Informe o nome da cor.");
      return;
    }
    const current = read();
    const cor = current?.cores.find((item) => item.id === corId && corViva(item));
    if (!cor) return;
    if (current?.date !== todayISO() || cor.date !== todayISO()) {
      flash("Dia fechado.");
      return;
    }
    if (cor.nome === limpo) return;
    commit((stateNow) => ({
      ...stateNow,
      cores: stateNow.cores.map((item) =>
        item.id === corId ? { ...item, nome: limpo, salvoEm: Date.now() } : item,
      ),
    }));
    flash(`Cor alterada para ${limpo}`);
  }

  function addOutro(
    machine: MachineId,
    station: number,
    ambos: boolean,
    side: Side,
    numero: string,
    referencia: string,
  ) {
    const cleanNumero = numero.trim();
    const cleanRef = referenciaLimpa(referencia);
    if (station < 1 || station > 8) {
      flash("Escolha a estação.");
      return false;
    }
    if (!cleanNumero && !cleanRef) {
      flash("Informe a numeração e a referência.");
      return false;
    }
    if (!cleanNumero || !cleanRef) {
      flash(cleanNumero ? "Falta a referência." : "Falta a numeração.");
      return false;
    }
    if (read()?.date !== todayISO()) {
      flash("Dia fechado.");
      return false;
    }
    const turnoTroca = sessao?.turno ?? "1";
    if (!dentroDaJanela(turnoTroca)) {
      flash("Fora do horário.");
      return false;
    }
    const item: OutroMatriz = {
      id: novoId(),
      date: todayISO(),
      turno: turnoTroca,
      machine,
      station,
      ambos,
      side: ambos ? "esq" : side,
      numero: cleanNumero,
      referencia: cleanRef,
      salvoEm: Date.now(),
    };
    commit((current) => ({
      ...current,
      date: todayISO(),
      turno: item.turno,
      outros: [...current.outros, item],
    }));
    flash("Troca de matriz adicionada");
    return true;
  }

  function removeOutro(id: string) {
    const current = read();
    if (!current) return;
    const item = current.outros.find((outro) => outro.id === id && outroVivo(outro));
    if (!item) return;
    if (current.date !== todayISO() || item.date !== todayISO()) {
      flash("Dia fechado.");
      return;
    }
    if (!dentroDaJanela(item.turno)) {
      flash("Fora do horário.");
      return;
    }
    const ligados = current.entries.filter((entry) => entry.outroId === id);
    const travado = ligados.find((entry) => !podeAlterarApontamento(entry));
    if (travado) {
      flash(avisoFechado(travado));
      return;
    }
    const drop = new Set(ligados.map((entry) => entry.id));
    holdRemovals(ligados);
    commit((s) => ({
      ...s,
      entries: s.entries.filter((entry) => !drop.has(entry.id)),
      outros: s.outros.map((outro) =>
        outro.id === id ? { ...outro, excluido: true, salvoEm: Date.now() } : outro,
      ),
    }));
    flash(ligados.length > 0 ? "Troca e perdas excluídas" : "Troca excluída");
  }

  function salvarContagens(
    machine: MachineId,
    station: number,
    side: Side,
    outroId: string,
    alvos: Record<string, number>,
  ) {
    const current = read();
    if (!current) return false;
    const at = Date.now();
    const turno = sessao?.papel === "preparador" ? (sessao.turno ?? "1") : turnoPeloRelogio(at);
    const dia = diaOperacional(turno, at);
    if (current.date !== dia) {
      flash("Dia fechado.");
      return false;
    }
    if (!dentroDaJanela(turno, at)) {
      flash("Fora do horário.");
      return false;
    }
    const rows = current.entries.filter((entry) => {
      if (!inShift(entry, current) || entry.machine !== machine) return false;
      if (outroId) return entry.outroId === outroId && entry.side === side;
      return !entry.outroId && entry.station === station && entry.side === side;
    });
    const remover: Entry[] = [];
    const faltas = new Map<string, number>();
    let travou = false;
    for (const [problem, bruto] of Object.entries(alvos)) {
      const alvo = Math.max(0, Math.floor(bruto));
      const doProblema = rows.filter((entry) => entry.problem === problem);
      const travados = doProblema.filter((entry) => !podeAlterarApontamento(entry));
      const livres = doProblema.filter((entry) => podeAlterarApontamento(entry)).sort((a, b) => a.at - b.at);
      if (alvo < travados.length) travou = true;
      const manter = Math.max(0, alvo - travados.length);
      remover.push(...livres.slice(manter));
      const atual = doProblema.length;
      if (alvo > atual) faltas.set(problem, alvo - atual);
    }
    const drop = new Set(remover.map((entry) => entry.id));
    if (remover.length > 0) holdRemovals(remover);
    commit((stateNow) => {
      const outro = outroId ? stateNow.outros.find((item) => item.id === outroId) : undefined;
      const slot = outro
        ? { numero: outro.numero, referencia: outro.referencia }
        : activeMatrix(stateNow.stations[stationKey(machine, station)], side);
      const numero = numeroLimpo(slot?.numero ?? "");
      const referencia = numero ? referenciaLimpa(slot?.referencia ?? "") : "";
      const novas: Entry[] = [];
      for (const [problem, quantidade] of faltas) {
        for (let i = 0; i < quantidade; i += 1) {
          novas.push({
            id: novoId(),
            date: dia,
            turno,
            machine,
            station: outro ? outro.station || station : station,
            side: outro && !outro.ambos ? outro.side : side,
            problem,
            at: at + i,
            matrizNumero: numero,
            matrizRel: referencia,
            autor: "",
            outroId,
            corId: "",
            corNome: "",
          });
        }
      }
      return { ...stateNow, turno, date: dia, entries: [...stateNow.entries.filter((entry) => !drop.has(entry.id)), ...novas] };
    });
    if (travou) {
      flash("Parte ficou bloqueada. O resto foi salvo.");
      return false;
    }
    return true;
  }

  function addProblem(machine: MachineId, station: number, side: Side, problem: string, outroId = "", corId = "") {
    const current = read();
    if (!current) return;
    const at = Date.now();
    const turno = sessao?.papel === "preparador" ? (sessao.turno ?? "1") : turnoPeloRelogio(at);
    const dia = diaOperacional(turno, at);
    if (current.date !== dia) {
      flash("Dia fechado.");
      return;
    }
    if (!dentroDaJanela(turno, at)) {
      flash("Fora do horário.");
      return;
    }
    const id = novoId();
    let snapshot = { numero: "", referencia: "" };
    commit((stateNow) => {
      const outro = outroId ? stateNow.outros.find((item) => item.id === outroId) : undefined;
      const cor = corId ? stateNow.cores.find((item) => item.id === corId) : undefined;
      const slot = outro
        ? { numero: outro.numero, referencia: outro.referencia }
        : activeMatrix(
            cor?.grades[String(station)] ?? stateNow.stations[stationKey(machine, station)],
            side,
          );
      snapshot = {
        numero: numeroLimpo(slot?.numero ?? ""),
        referencia: numeroLimpo(slot?.numero ?? "") ? referenciaLimpa(slot?.referencia ?? "") : "",
      };
      const entry: Entry = {
        id,
        date: dia,
        turno,
        machine,
        station: outro ? outro.station || station : station,
        side: outro && !outro.ambos ? outro.side : side,
        problem,
        at,
        matrizNumero: snapshot.numero,
        matrizRel: snapshot.referencia,
        autor: "",
        outroId,
        corId: outro ? "" : (cor?.id ?? ""),
        corNome: outro ? "" : (cor?.nome ?? ""),
      };
      return { ...stateNow, turno, date: dia, entries: [...stateNow.entries, entry] };
    });
    navigator.vibrate?.(12);
  }

  function sameAuthor(_entry: Entry) {
    return true;
  }

  function removeCount(machine: MachineId, station: number, side: Side, problem: string, outroId: string, quantidade: number, corId = "") {
    const current = read();
    if (!current) return;
    const primeira = coresDaMaquina(current, machine)[0]?.id ?? "";
    const pool = current.entries.filter(
      (entry) =>
        inShift(entry, current) &&
        entry.machine === machine &&
        entry.problem === problem &&
        sameAuthor(entry) &&
        (outroId
          ? entry.outroId === outroId
          : !entry.outroId &&
            entry.station === station &&
            entry.side === side &&
            (!corId || entry.corId === corId || (entry.corId === "" && corId === primeira))),
    );
    const matches = [...pool].reverse().filter((entry) => podeAlterarApontamento(entry)).slice(0, quantidade);
    if (matches.length === 0) {
      const fechado = [...pool].reverse().find((entry) => !podeAlterarApontamento(entry));
      if (fechado) flash(avisoFechado(fechado));
      return;
    }
    removeMany(
      matches.map((entry) => entry.id),
      matches.length === 1 ? "1 sola excluída" : `${matches.length} solas excluídas`,
      false,
    );
  }

  function removeMany(ids: string[], label: string, avisar = true) {
    const current = read();
    if (!current || ids.length === 0) return;
    const gone = current.entries.filter((entry) => ids.includes(entry.id) && podeAlterarApontamento(entry));
    if (gone.length === 0) {
      const fechado = current.entries.find((entry) => ids.includes(entry.id));
      flash(fechado ? avisoFechado(fechado) : "Dia fechado.");
      return;
    }
    holdRemovals(gone);
    const drop = new Set(gone.map((entry) => entry.id));
    commit((s) => ({ ...s, entries: s.entries.filter((entry) => !drop.has(entry.id)) }));
    if (!avisar) return;
    flash(label, () => {
      releaseHold(gone.map((entry) => entry.id));
      commit((s) => ({
        ...s,
        entries: [
          ...s.entries,
          ...gone.filter((entry) => !s.entries.some((item) => item.id === entry.id)),
        ],
      }));
    });
  }

  function gravarHoras(dia: HorasDia) {
    const junto = juntarHoras(horasRef.current, dia) ?? dia;
    horasRef.current = junto;
    salvarHorasLocal(junto);
    setHorasDia(junto);
    void pushApontamentos({
      data: {
        upserts: [],
        removed: [],
        revives: [],
        date: dia.date,
        outros: [],
        cores: [],
        fechamentos: [],
        producao: [],
        horas: junto,
        modelos: null,
      },
    });
  }

  const header = headerFor(screen);
  const telaFixa = screen.kind === "hub" || screen.kind === "papel";
  const telaProducao = screen.kind === "producao";
  const telaEstacoes = screen.kind === "stations";
  const telaMatrizes = screen.kind === "matrices";
  const telaCentral = telaProducao || telaEstacoes || telaMatrizes;
  const telaProblemas = screen.kind === "problems";
  const telaBloco = screen.kind === "machines" || screen.kind === "fechamento" || screen.kind === "horas" || screen.kind === "config" || telaCentral || telaProblemas;

  return (
    <div className="relative flex h-dvh flex-col bg-bg text-fg">
      <header className="shrink-0 border-b border-line bg-surface">
        <div className="h-1 bg-accent" />
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3 lg:max-w-none lg:px-5">
          <div className="min-w-0 flex-1">
            {screen.kind === "sheet" ? (
              <>
                <h1 className="font-display text-2xl leading-none tracking-wide text-accent lg:text-4xl">
                  {papel === "lider" ? "Dashboard geral" : "Lançamentos"}
                </h1>
              </>
            ) : (
              <>
                <h1 className="font-display text-3xl leading-none tracking-wide text-accent">
                  Injeção EVA
                </h1>
                <p className="font-display text-xl leading-none text-fg">(Sobral)</p>
                {header.context ? (
                  <p className="mt-1 truncate text-sm font-semibold text-muted">{header.context}</p>
                ) : null}
              </>
            )}
            {cloud === true ? (
              <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-accent">
                <span className="size-2.5 shrink-0 rounded-full bg-[#2f7d4a]" />
                Server: Online
              </p>
            ) : cloud === false ? (
              <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-muted">
                <span className="size-2.5 shrink-0 rounded-full bg-[#c4342d]" />
                Server: Offline
              </p>
            ) : null}
          </div>
          <div data-nav="" className="hidden shrink-0 items-center gap-2 lg:flex">
              <button
                type="button"
                onClick={irParaCasa}
                className="inline-flex items-center gap-2 rounded-tile border border-line bg-surface px-3 py-2 text-sm font-semibold"
              >
                <House className="size-4" />
                Início
              </button>
              <button
                type="button"
                onClick={() => push({ kind: "fechamento" })}
                className={cx(
                  "inline-flex items-center rounded-tile px-3 py-2 text-sm font-semibold",
                  screen.kind === "fechamento" ? "bg-accent text-accent-ink" : "border border-line bg-surface",
                )}
              >
                Fechamento
              </button>
              <button
                type="button"
                onClick={() => push({ kind: "horas" })}
                className={cx(
                  "inline-flex items-center rounded-tile px-3 py-2 text-sm font-semibold",
                  screen.kind === "horas" ? "bg-accent text-accent-ink" : "border border-line bg-surface",
                )}
              >
                Horas
              </button>
              <button
                type="button"
                onClick={() => push({ kind: "config" })}
                className={cx(
                  "inline-flex items-center rounded-tile px-3 py-2 text-sm font-semibold",
                  screen.kind === "config" || screen.kind === "lados" ? "bg-accent text-accent-ink" : "border border-line bg-surface",
                )}
              >
                Configurações
              </button>
              <button
                type="button"
                onClick={back}
                className="inline-flex items-center gap-2 rounded-tile bg-accent px-3 py-2 text-sm font-semibold text-accent-ink"
              >
                <ChevronLeft className="size-4" />
                Voltar
              </button>
            </div>
          <div className="relative z-50 lg:hidden">
            <button
              type="button"
              onClick={abrirMenu}
              aria-expanded={menuAberto}
              aria-label="Menu"
              className={cx(
                "inline-flex size-11 shrink-0 items-center justify-center rounded-tile border",
                menuAberto ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface",
              )}
            >
              <Menu className="size-5" />
            </button>
            {menuAberto ? (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-3xl border border-line bg-surface p-2 shadow-[0_16px_40px_rgba(30,58,95,0.18)]">
                {(
                  [
                    { kind: "fechamento" as const, nome: "Fechamento", icone: ClipboardList },
                    { kind: "horas" as const, nome: "Horas", icone: Clock },
                    { kind: "config" as const, nome: "Configurações", icone: Settings },
                  ]
                ).map((item) => {
                  const Icone = item.icone;
                  const ativo = screen.kind === item.kind || (item.kind === "config" && screen.kind === "lados");
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => irDoMenu({ kind: item.kind })}
                      className={cx(
                        "flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left",
                        ativo ? "bg-accent text-accent-ink" : "text-fg",
                      )}
                    >
                      <span className={cx("grid size-10 shrink-0 place-items-center rounded-xl", ativo ? "bg-white/20" : "bg-accent-soft text-accent")}>
                        <Icone className="size-5" strokeWidth={2.1} />
                      </span>
                      <span className="font-display text-2xl leading-none">{item.nome}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <InstallPrompt />
      <UpdateNotice />
      {menuAberto ? (
        <div className="fixed inset-0 z-40 bg-black/25" onClick={() => setMenuAberto(false)} />
      ) : null}
      {hubAlvo ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => setHubAlvo(null)}
        >
          <div className="w-full max-w-sm rounded-[1.75rem] bg-surface p-4 shadow-[0_16px_40px_rgba(29,42,58,0.18)]" onClick={(event) => event.stopPropagation()}>
            <HubMaquina
              machine={hubAlvo}
              turno={sessao?.turno ?? state.turno}
              mostrarNome
              onProducao={() => {
                const machine = hubAlvo;
                setHubAlvo(null);
                push({ kind: "producao", machine });
              }}
              onPerdas={() => {
                const machine = hubAlvo;
                setHubAlvo(null);
                push({ kind: "stations", machine });
              }}
              onGrade={() => {
                const machine = hubAlvo;
                setHubAlvo(null);
                push({ kind: "matrices", machine });
              }}
            />
          </div>
        </div>
      ) : null}

      {banner ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-4 pb-4">
          <div
            role="status"
            className="pointer-events-auto mx-auto flex w-full max-w-6xl items-center gap-3 rounded-tile bg-accent px-4 py-3 text-accent-ink"
          >
            <span className="min-w-0 flex-1 text-base font-semibold">{banner.text}</span>
            {banner.undo ? (
              <button
                type="button"
                onClick={() => {
                  const undo = banner.undo;
                  setBanner(null);
                  undo?.();
                }}
                className="shrink-0 rounded-tile bg-accent-ink/15 px-3 py-2 font-semibold"
              >
                Desfazer
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div ref={scroller} className={cx("min-h-0 flex-1 overflow-x-hidden", telaFixa || telaBloco ? "overflow-hidden" : "overflow-y-auto")}>
        <div
          key={key}
          className={cx(
            "mx-auto w-full min-w-0",
            telaFixa
              ? "flex h-full items-center justify-center px-3 sm:px-6"
              : telaBloco
                ? "flex h-full min-h-0 flex-col px-3 py-3 sm:px-4"
                : "px-3 py-4 sm:px-4",
            !telaFixa &&
              !telaBloco &&
              (screen.kind === "outros" || screen.kind === "produtos" ? "pb-4" : "pb-28"),
            screen.kind === "sheet" ? "max-w-6xl lg:max-w-none lg:px-5 lg:py-3" : "max-w-6xl lg:px-8",
            dir === "forward" ? "enter-forward" : "enter-back",
          )}
        >
          {screen.kind === "papel" ? (
            <PortaScreen onPick={chooseSessao} />
          ) : null}

          {screen.kind === "fechamento" ? (
            <Suspense fallback={<p className="py-8 text-center text-sm text-muted">Abrindo o fechamento…</p>}>
              <FechamentoTurno
                state={state}
                onCommit={commit}
                onNotice={(text) => flash(text)}
                pelasHoras={pelasHoras}
                horasVersao={versaoHoras(horasDia)}
              />
            </Suspense>
          ) : null}

          {screen.kind === "horas" ? (
            <Suspense fallback={<p className="py-8 text-center text-sm text-muted">Abrindo as horas…</p>}>
            <AcompanhamentoHoras
              aoVoltar={horasDentro}
              onProducao={(machine, numero, pares, date, turno) => corrigirProducao(date, machine, turno, { [numero]: pares })}
              enviarProducao={pelasHoras}
              remoto={horasDia}
              onGravar={gravarHoras}
              modelos={state.modelos}
              catalogoRemoto={catalogoRemoto}
              onCatalogo={(pacote) => {
                void pushApontamentos({ data: { catalogo: pacote } }).catch(() => undefined);
              }}
            />
            </Suspense>
          ) : null}

          {screen.kind === "produtos" ? (
            <Suspense fallback={<p className="py-8 text-center text-sm text-muted">Abrindo os produtos…</p>}>
              <AcompanhamentoHoras
                aoVoltar={horasDentro}
                onProducao={() => undefined}
                enviarProducao={false}
                remoto={null}
                onGravar={() => undefined}
                modelos={state.modelos}
                somenteProdutos
                catalogoRemoto={catalogoRemoto}
                onCatalogo={(pacote) => {
                  void pushApontamentos({ data: { catalogo: pacote } }).catch(() => undefined);
                }}
              />
            </Suspense>
          ) : null}

          {screen.kind === "config" ? (
            <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
              <h2 className="shrink-0 text-center font-display text-4xl leading-none text-accent">Configurações</h2>
              <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] p-3">
                <div className="grid gap-2">
                  <button
                    type="button"
                    onClick={() => setPainelConfig("lados")}
                    className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                      <Columns2 className="size-5" strokeWidth={2.1} />
                    </span>
                    <span className="font-display text-2xl leading-none">Lados</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPainelConfig("produtos")}
                    className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                      <Layers className="size-5" strokeWidth={2.1} />
                    </span>
                    <span className="font-display text-2xl leading-none">Produtos</span>
                  </button>
                  <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                      <Boxes className="size-5" strokeWidth={2.1} />
                    </span>
                    <p className="min-w-0 flex-1 font-display text-2xl leading-none">Horas por caixa</p>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pelasHoras}
                      aria-label="Ativar horas por caixa"
                      onClick={alternarProducaoHoras}
                      className={cx("relative h-8 w-14 shrink-0 rounded-full", pelasHoras ? "bg-accent" : "bg-line")}
                    >
                      <span className={cx("absolute top-1 size-6 rounded-full bg-white", pelasHoras ? "left-7" : "left-1")} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {painelConfig === "lados" ? (
            <div className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4" onClick={() => setPainelConfig(null)}>
              <div
                className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
                onClick={(event) => event.stopPropagation()}
              >
                <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">Lados</p>
                <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
                  <div className="grid grid-cols-2 gap-2">
                    {MAQUINAS_PISO.map((machine) => {
                      const [ladoA, ladoB] = variantesDe(machine);
                      const opcoes = [machine, ladoA, ladoB] as const;
                      return (
                        <div key={machine} className="rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3">
                          <p className="text-center font-display text-2xl leading-none">{machine}</p>
                          <div className="mt-3 grid grid-cols-3 gap-2">
                            {opcoes.map((id) => {
                              const ligado = state.modelos.includes(id);
                              const nome = id === machine ? "Base" : id.endsWith("A") ? "A" : "B";
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  aria-pressed={ligado}
                                  aria-label={`${ligado ? "Desligar" : "Ligar"} ${id}`}
                                  onClick={() => alternarLado(id)}
                                  className={cx(
                                    "h-11 whitespace-nowrap rounded-xl text-sm font-semibold",
                                    ligado ? "bg-accent text-accent-ink" : "bg-surface text-muted",
                                  )}
                                >
                                  {nome}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {painelConfig === "produtos" ? (
            <div className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4" onClick={() => setPainelConfig(null)}>
              <div
                className="flex h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
                onClick={(event) => event.stopPropagation()}
              >
                <Suspense fallback={<p className="py-8 text-center text-sm text-muted">Abrindo os produtos…</p>}>
                  <AcompanhamentoHoras
                    aoVoltar={horasDentro}
                    onProducao={() => undefined}
                    enviarProducao={false}
                    remoto={null}
                    onGravar={() => undefined}
                    modelos={state.modelos}
                    somenteProdutos
                    catalogoRemoto={catalogoRemoto}
                    onCatalogo={(pacote) => {
                      void pushApontamentos({ data: { catalogo: pacote } }).catch(() => undefined);
                    }}
                  />
                </Suspense>
              </div>
            </div>
          ) : null}

          {screen.kind === "lados" ? (
            <div className="mx-auto w-full max-w-md">
              <div className="grid gap-2">
                {MAQUINAS_PISO.map((machine) => {
                  const [ladoA, ladoB] = variantesDe(machine);
                  const opcoes = [machine, ladoA, ladoB] as const;
                  return (
                    <div key={machine} className="flex items-center justify-between gap-3 rounded-tile border border-line bg-surface px-4 py-3">
                      <span className="font-display text-3xl leading-none">{machine}</span>
                      <div className="flex gap-1">
                        {opcoes.map((id) => {
                          const ligado = state.modelos.includes(id);
                          const nome = id === machine ? "Base" : id.endsWith("A") ? "A" : "B";
                          return (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={ligado}
                              aria-label={`${ligado ? "Desligar" : "Ligar"} ${id}`}
                              onClick={() => alternarLado(id)}
                              className={cx(
                                "min-w-11 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold",
                                ligado ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted",
                              )}
                            >
                              {nome}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {papel === "preparador" && screen.kind === "machines" ? (
            <MachinesScreen state={state} onOpen={openMachine} />
          ) : null}

          {papel === "preparador" && screen.kind === "modelo" ? (
            <ModeloScreen
              opcoes={ladosAtivos(state.modelos, screen.machine)}
              onPick={(escolhida) => setHubAlvo(escolhida)}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "hub" ? (
            <HubMaquina
              machine={screen.machine}
              turno={sessao?.turno ?? state.turno}
              onProducao={() => push({ kind: "producao", machine: screen.machine })}
              onPerdas={() => push({ kind: "stations", machine: screen.machine })}
              onGrade={() => push({ kind: "matrices", machine: screen.machine })}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "producao" ? (
            <ProducaoScreen
              state={state}
              machine={screen.machine}
              turno={sessao?.turno ?? state.turno}
              onSave={(valores) => salvarProducao(screen.machine, sessao?.turno ?? state.turno, valores)}
              pelasHoras={pelasHoras}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "ask" ? (
            <AskScreen
              machine={screen.machine}
              onEdit={() => push({ kind: "matrices", machine: screen.machine })}
              onSkip={() => replaceTop({ kind: "stations", machine: screen.machine })}
              onTrocar={() => push({ kind: "machines" })}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "matrices" ? (
            <MatrixGradeScreen
              state={state}
              machine={screen.machine}
              escolher={screen.escolher}
              onVoltar={back}
              onSave={(configs) => saveGrade(screen.machine, configs)}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "stations" ? (
            <StationsScreen
              state={state}
              machine={screen.machine}
              offDay={offDay}
              onDownload={() => void baixarFicha(screen.machine)}
              onEditar={() => push({ kind: "matrices", machine: screen.machine })}
              onProduto={() => push({ kind: "matrices", machine: screen.machine, escolher: true })}
              onOpen={(station) => abrirApontamento(screen.machine, station)}
              onEscolherLado={(station, side) =>
                push({ kind: "problems", machine: screen.machine, station, side })
              }
              ladoInicial={screen.lado ?? 0}
              onOpenOutro={(outro) => abrirApontamento(screen.machine, outro.station, outro)}
              onDeleteOutro={removeOutro}
              onSalvarTroca={(station, ambos, side, numero, referencia) =>
                addOutro(screen.machine, station, ambos, side, numero, referencia)
              }
            />
          ) : null}

          {papel === "preparador" && screen.kind === "side" ? (
            <SideScreen
              state={state}
              machine={screen.machine}
              station={screen.station}
              offDay={offDay}
              outroId={screen.outroId}
              onChoose={(side) =>
                push({
                  kind: "problems",
                  machine: screen.machine,
                  station: screen.station,
                  side,
                  outroId: screen.outroId,
                })
              }
            />
          ) : null}

          {papel === "preparador" && screen.kind === "problems" ? (
            <ProblemsScreen
              state={state}
              machine={screen.machine}
              station={screen.station}
              side={screen.side}
              offDay={offDay}
              outroId={screen.outroId ?? ""}
              bloqueioRef={bloqueioRef}
              onDescartar={confirmarSaida}
              onFicar={ficarNaTela}
              onSave={(alvos) => salvarContagens(screen.machine, screen.station, screen.side, screen.outroId ?? "", alvos)}
              onEstacoes={() => voltarAoSalvar("stations")}
              onLados={() => voltarAoSalvar("side")}
            />
          ) : null}

          {papel && screen.kind === "sheet" ? (
            <Suspense fallback={<p className="py-8 text-center text-sm text-muted">Abrindo o painel…</p>}>
            <SheetScreen
              state={state}
              today={today}
              offDay={offDay}
              onDate={setDate}
              onTurno={setTurno}
              papel={papel}
              onDelete={(entries) =>
                removeMany(
                  entries.map((entry) => entry.id),
                  entries.length === 1 ? "1 apontamento excluído" : `${entries.length} apontamentos excluídos`,
                )
              }
              onNotice={(text) => flash(text)}
              onCorrigirProducao={corrigirProducao}
              onLancarPerda={lancarCorrecao}
              onApagarPerda={apagarCorrecao}
            />
            </Suspense>
          ) : null}
        </div>
      </div>
      {rolou ? (
        <button
          type="button"
          aria-label="Voltar ao início"
          onClick={() => scroller.current?.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed bottom-24 right-4 z-40 grid size-11 place-items-center rounded-full border border-[#d5dee8] bg-white text-[#1e3a5f] shadow-[0_8px_20px_rgba(30,58,95,0.16)] lg:bottom-6"
        >
          <ChevronDown className="size-5 rotate-180" />
        </button>
      ) : null}
      <nav data-nav="" className="shrink-0 border-t border-line bg-surface px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={irParaCasa}
              className="inline-flex items-center justify-center gap-2 rounded-tile border border-line py-3 text-sm font-semibold"
            >
              <House className="size-5" />
              Início
            </button>
            <button
              type="button"
              onClick={back}
              className="inline-flex items-center justify-center gap-2 rounded-tile bg-accent py-3 text-sm font-semibold text-accent-ink"
            >
              <ChevronLeft className="size-5" />
              Voltar
            </button>
          </div>
        </nav>
    </div>
  );
}

function Loading() {
  return (
    <main className="flex h-dvh flex-col bg-bg text-fg">
      <header className="border-b border-line bg-surface">
        <div className="h-1 bg-accent" />
        <div className="px-4 py-4">
          <h1 className="font-display text-3xl leading-none tracking-wide text-accent">
            Injeção EVA
          </h1>
          <p className="font-display text-xl leading-none text-fg">(Sobral)</p>
          <p className="mt-2 text-base text-muted">Carregando o turno…</p>
        </div>
      </header>
    </main>
  );
}

function headerFor(screen: Screen): { context: string } {
  switch (screen.kind) {
    case "turnos":
      return { context: "" };
    case "machines":
      return { context: "" };
    case "modelo":
      return { context: "" };
    case "ask":
      return { context: `Máquina ${screen.machine}` };
    case "cor":
      return { context: `Máquina ${screen.machine} · cor` };
    case "troca-cor":
      return { context: `Máquina ${screen.machine} · troca de cor` };
    case "matrices":
      return { context: "" };
    case "hub":
      return { context: "" };
    case "producao":
      return { context: "" };
    case "stations":
      return { context: "" };
    case "outros":
      return { context: `Máquina ${screen.machine} · troca de matriz` };
    case "side":
      return { context: "" };
    case "problems":
      return { context: "" };
    case "sheet":
      return { context: "Lançamentos" };
    case "fechamento":
      return { context: "" };
    case "horas":
      return { context: "" };
    case "produtos":
      return { context: "" };
    case "lados":
      return { context: "Lados" };
    case "config":
      return { context: "" };
    case "menu":
      return { context: "" };
    case "papel":
      return { context: "" };
  }
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-muted">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        maxLength={32}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-tile border border-line bg-surface-2 px-3 py-3 text-base text-fg placeholder:text-muted"
      />
    </label>
  );
}

function PortaScreen({ onPick }: { onPick: (sessao: Sessao) => void }) {
  const turnos = [
    { turno: "1" as const, icone: Sun },
    { turno: "2" as const, icone: Sunset },
    { turno: "3" as const, icone: Moon },
  ];
  return (
    <div className="mx-auto grid w-full max-w-md gap-2">
      {turnos.map(({ turno, icone: Icone }) => (
        <button
          key={turno}
          type="button"
          onContextMenu={(event) => event.preventDefault()}
          onClick={() => onPick({ papel: "preparador", turno })}
          className="flex items-center gap-3 rounded-tile bg-accent px-4 py-3.5 text-accent-ink"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/20">
            <Icone className="size-5" strokeWidth={2.1} />
          </span>
          <span className="font-display text-3xl leading-none">{TURNO_LABEL[turno]}</span>
        </button>
      ))}
      <button
        type="button"
        onContextMenu={(event) => event.preventDefault()}
        onClick={() => onPick({ papel: "lider", turno: null })}
        className="flex items-center gap-3 rounded-tile border border-line bg-surface px-4 py-3.5 text-fg"
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
          <LayoutDashboard className="size-5" strokeWidth={2.1} />
        </span>
        <span className="font-display text-2xl leading-none">Dashboard geral</span>
      </button>
    </div>
  );
}

const GRADE_DIA_KEY = "injecao-grade-dia-v1";

function chaveGradeDia(turno: Turno, machine: MachineId, now = Date.now()) {
  return `${diaOperacional(turno, now)}|${turno}|${machine}`;
}

function gradePerguntada(turno: Turno, machine: MachineId) {
  try {
    const raw = localStorage.getItem(GRADE_DIA_KEY);
    const data: unknown = raw ? JSON.parse(raw) : {};
    if (!data || typeof data !== "object") return false;
    return Boolean((data as Record<string, unknown>)[chaveGradeDia(turno, machine)]);
  } catch {
    return false;
  }
}

function marcarGradeDia(turno: Turno, machine: MachineId) {
  try {
    const raw = localStorage.getItem(GRADE_DIA_KEY);
    const data: Record<string, number> =
      raw && typeof JSON.parse(raw) === "object" ? (JSON.parse(raw) as Record<string, number>) : {};
    data[chaveGradeDia(turno, machine)] = Date.now();
    localStorage.setItem(GRADE_DIA_KEY, JSON.stringify(data));
  } catch {
    /* a confirmação vale só neste aparelho */
  }
}

function HubMaquina({
  machine,
  turno,
  mostrarNome = false,
  onProducao,
  onPerdas,
  onGrade,
}: {
  machine: MachineId;
  turno: Turno;
  mostrarNome?: boolean;
  onProducao: () => void;
  onPerdas: () => void;
  onGrade: () => void;
}) {
  const [perguntar, setPerguntar] = useState(false);
  function abrirPerdas() {
    if (gradePerguntada(turno, machine)) {
      onPerdas();
      return;
    }
    setPerguntar(true);
  }
  function responder(atualizar: boolean) {
    marcarGradeDia(turno, machine);
    setPerguntar(false);
    if (atualizar) onGrade();
    else onPerdas();
  }
  if (perguntar) {
    return (
      <div>
        <p className="text-center text-lg font-semibold">Deseja atualizar a grade de matrizes?</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => responder(true)} className="rounded-2xl border border-line bg-white py-3 text-sm font-semibold">
            Sim
          </button>
          <button type="button" onClick={() => responder(false)} className="rounded-2xl border border-line bg-white py-3 text-sm font-semibold">
            Não
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid w-full max-w-sm gap-2">
      {mostrarNome ? <p className="mb-1 text-center font-display text-4xl leading-none text-accent">{machine}</p> : null}
      <button
        type="button"
        onClick={onProducao}
        className="flex items-center gap-3 rounded-tile border border-line bg-white px-4 py-4 text-left"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
          <Boxes className="size-6" strokeWidth={2.1} />
        </span>
        <span className="font-display text-3xl leading-none">Produção</span>
      </button>
      <button
        type="button"
        onClick={abrirPerdas}
        className="flex items-center gap-3 rounded-tile border border-line bg-white px-4 py-4 text-left"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
          <TriangleAlert className="size-6" strokeWidth={2.1} />
        </span>
        <span className="font-display text-3xl leading-none">Perdas</span>
      </button>
    </div>
  );
}

function IconeEditar() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function IconeTroca() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h13" />
      <path d="M14 3l4 4-4 4" />
      <path d="M20 17H7" />
      <path d="M10 13l-4 4 4 4" />
    </svg>
  );
}

type NumeroProducao = { id: string; numero: string };

/** Um campo por numeração. Lado, estação e referência não abrem outro campo. */
function numerosProducao(state: State, machine: MachineId, date: string, turno: Turno): NumeroProducao[] {
  const vistos = new Set<string>();
  const lista: NumeroProducao[] = [];
  function incluir(numero: string) {
    const limpo = numero.trim();
    if (!limpo || vistos.has(limpo)) return;
    vistos.add(limpo);
    lista.push({ id: limpo, numero: limpo });
  }
  for (const station of STATIONS) {
    const config = state.stations[stationKey(machine, station)];
    if (!config) continue;
    if (config.ambos) {
      incluir(numeroLimpo(config.numero));
      continue;
    }
    incluir(numeroLimpo(config.esq.numero));
    incluir(numeroLimpo(config.dir.numero));
  }
  for (const outro of state.outros) {
    if (!outroVivo(outro) || outro.machine !== machine || outro.date !== date || outro.turno !== turno) continue;
    incluir(numeroLimpo(outro.numero));
  }
  return lista.sort((a, b) => a.numero.localeCompare(b.numero, "pt-BR", { numeric: true }));
}

function ProducaoScreen({
  state,
  machine,
  turno,
  onSave,
  pelasHoras,
}: {
  state: State;
  machine: MachineId;
  turno: Turno;
  onSave: (valores: Record<string, number>) => void;
  pelasHoras: boolean;
}) {
  const numeros = numerosProducao(state, machine, state.date, turno);
  const assinatura = numeros.map((item) => item.id).join("|");
  const [valores, setValores] = useState<Record<string, string>>({});
  const [sujo, setSujo] = useState(false);
  const [editando, setEditando] = useState(
    () =>
      !(state.producao ?? []).some(
        (item) => diaDoApontamento(item) === state.date && item.turno === turno && item.machine === machine && item.pares > 0,
      ),
  );

  useEffect(() => {
    if (sujo) return;
    const proximo: Record<string, string> = {};
    for (const item of state.producao ?? []) {
      if (diaDoApontamento(item) !== state.date || item.turno !== turno || item.machine !== machine || item.pares <= 0) continue;
      proximo[item.numero] = String(item.pares);
    }
    setValores(proximo);
    setEditando(Object.keys(proximo).length === 0);
  }, [state.date, state.producao, turno, machine, assinatura, sujo]);

  const producao = numeros.reduce((soma, item) => soma + (Number(valores[item.id]) || 0), 0);
  const perdas = paresDasEntradas(
    state.entries.filter((entry) => entry.date === state.date && entry.turno === turno && entry.machine === machine),
  );
  const livre = editando && !pelasHoras;

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col">
      <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
        <div className="mx-auto w-fit shrink-0">
          <h2 className="text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</h2>
          <div className="mt-3 h-px w-full bg-[#b7c6d6]" />
        </div>
        <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(state.date)}</p>
        <div className="mt-5 shrink-0 grid grid-cols-3 overflow-hidden rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] text-center shadow-[0_4px_10px_rgba(29,42,58,0.08)]">
          <div className="px-2 py-3">
            <p className="text-xs font-semibold text-muted">Produção</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums">{producao}</p>
          </div>
          <div className="border-x border-[#d5dee8] px-2 py-3">
            <p className="text-xs font-semibold text-muted">Perdas</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums">{perdas}</p>
          </div>
          <div className="px-2 py-3">
            <p className="text-xs font-semibold text-muted">% perdas</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums">{textoPercentual(percentualPerda(perdas, producao))}</p>
          </div>
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {numeros.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-[#d5dee8] bg-[#f2f2f2] px-4 py-8 text-center text-base text-muted">
            Sem matrizaria.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {numeros.map((item) => (
              <label
                key={item.id}
                data-bloco=""
                className="flex min-h-28 flex-col rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-center shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
              >
                <span className="font-display text-4xl leading-none">Nº {item.numero}</span>
                <input
                  inputMode="numeric"
                  value={valores[item.id] ?? ""}
                  aria-label={`Pares de ${item.numero}`}
                  placeholder="0"
                  readOnly={!livre}
                  onChange={(event) => {
                    if (!livre) return;
                    const limpo = event.target.value.replace(/\D/g, "").slice(0, 6);
                    setSujo(true);
                    setValores((atual) => ({ ...atual, [item.id]: limpo }));
                  }}
                  className={cx(
                    "mt-2 w-full rounded-xl border border-[#d5dee8] bg-white px-3 py-3 text-center font-display text-3xl leading-none tabular-nums",
                    livre ? "" : "text-muted",
                  )}
                />
              </label>
            ))}
          </div>
        )}
        </div>
        <div className="mt-4 shrink-0">
        {editando && !pelasHoras ? (
          <button
            type="button"
            disabled={numeros.length === 0}
            onClick={() => {
              const gravar: Record<string, number> = {};
              for (const item of numeros) gravar[item.id] = Number(valores[item.id]) || 0;
              setSujo(false);
              setEditando(false);
              onSave(gravar);
            }}
            className="w-full rounded-2xl bg-ok py-4 font-display text-3xl leading-none text-ok-ink disabled:opacity-50"
          >
            Salvar
          </button>
        ) : pelasHoras ? (
          <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-center text-sm font-semibold text-emerald-800">
            A produção deste turno vem das caixas verdes das horas.
          </p>
        ) : (
          <button
            type="button"
            onClick={() => {
              setEditando(true);
              setSujo(true);
            }}
            className="w-full rounded-2xl border border-line bg-white py-4 font-display text-3xl leading-none text-fg"
          >
            Editar produção
          </button>
        )}
      </div>
      </div>
    </div>
  );
}


function perdasNoCartao(state: State, machine: MaquinaPiso) {
  const [ladoA, ladoB] = variantesDe(machine);
  return [machine, ladoA, ladoB].reduce((soma, id) => soma + shiftEntries(state, id).length, 0);
}

function MachinesScreen({
  state,
  onOpen,
}: {
  state: State;
  onOpen: (machine: MachineId) => void;
}) {
  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col">
      <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
        <div className="mx-auto w-fit shrink-0">
          <p className="text-center font-display text-5xl leading-none tracking-wide text-accent">{TURNO_LABEL[state.turno]}</p>
          <div className="mt-3 h-px w-full bg-[#b7c6d6]" />
        </div>
        <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(state.date)}</p>
        <div className="mt-5 min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-2 gap-2">
          {MAQUINAS_PISO.map((machine) => {
            const count = perdasNoCartao(state, machine);
            return (
              <button
                key={machine}
                type="button"
                onClick={() => onOpen(machine)}
                className="flex min-h-28 flex-col rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-center shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
              >
                <span className="font-display text-4xl leading-none">{machine}</span>
                <span className="mx-1 mt-2 h-px bg-[#b7c6d6]" />
                <span className="mt-2 flex flex-1 flex-col items-center justify-center">
                  {count > 0 ? (
                    <>
                      <span className="font-display text-3xl leading-none tabular-nums text-accent">{count}</span>
                      <span className="mt-1 text-sm font-semibold text-muted">Perdas</span>
                    </>
                  ) : (
                    <span className="text-base font-semibold leading-tight text-muted">Sem perdas</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        </div>
      </div>
    </div>
  );
}

function ModeloScreen({ opcoes, onPick }: { opcoes: MachineId[]; onPick: (machine: MachineId) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-3">
      <div className="rounded-tile bg-accent px-5 py-6">
        <h2 className="font-display text-5xl leading-none tracking-wide text-accent-ink">Selecione a máquina</h2>
      </div>
      {opcoes.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onPick(id)}
          className="rounded-tile border border-line bg-surface py-7 text-center font-display text-5xl leading-none tracking-wide"
        >
          {id}
        </button>
      ))}
    </div>
  );
}

function CorScreen({ machine, onSave }: { machine: MachineId; onSave: (nome: string) => void }) {
  const [nome, setNome] = useState("");
  return (
    <div>
      <h2 className="font-display text-4xl leading-none">{machine}</h2>
      <div className="mt-4">
        <Field label="Cor" value={nome} placeholder="Preto" onChange={setNome} />
      </div>
      <button
        type="button"
        onClick={() => onSave(nome)}
        className="mt-4 w-full rounded-tile bg-accent py-4 font-display text-3xl leading-none text-accent-ink"
      >
        Começar
      </button>
    </div>
  );
}

function TrocaCorScreen({
  state,
  machine,
  corId,
  offDay,
  onSave,
}: {
  state: State;
  machine: MachineId;
  corId: string;
  offDay: boolean;
  onSave: (nome: string, stations: number[], grades: Record<string, StationConfig>) => void;
}) {
  const origem = state.cores.find((item) => item.id === corId);
  const [nome, setNome] = useState("");
  const [escolhidas, setEscolhidas] = useState<number[]>([]);
  const [grades, setGrades] = useState<Record<string, StationConfig>>({});

  function alternar(station: number) {
    setEscolhidas((atual) => {
      if (atual.includes(station)) {
        setGrades((base) => {
          const next = { ...base };
          delete next[String(station)];
          return next;
        });
        return atual.filter((item) => item !== station);
      }
      const config = origem?.grades[String(station)] ?? state.stations[stationKey(machine, station)] ?? emptyConfig();
      setGrades((base) => ({ ...base, [String(station)]: config }));
      return [...atual, station].sort((a, b) => a - b);
    });
  }

  function patch(station: number, config: StationConfig) {
    setGrades((base) => ({ ...base, [String(station)]: config }));
  }

  return (
    <div>
      <h2 className="font-display text-4xl leading-none">Troca de cor</h2>
      <div className="mt-4">
        <Field label="Nome da cor" value={nome} placeholder="Azul" onChange={setNome} />
      </div>
      <p className="mb-2 mt-4 text-sm font-semibold text-muted">Estações que mudaram</p>
      <div className="grid grid-cols-4 gap-2">
        {STATIONS.map((station) => {
          const ligada = escolhidas.includes(station);
          return (
            <button
              key={station}
              type="button"
              onClick={() => alternar(station)}
              className={cx(
                "rounded-tile py-3 font-display text-2xl leading-none",
                ligada ? "bg-accent text-accent-ink" : "border border-line bg-surface",
              )}
            >
              {pad2(station)}
            </button>
          );
        })}
      </div>
      {escolhidas.map((station) => {
        const config = grades[String(station)] ?? emptyConfig();
        return (
          <div key={station} className="mt-4 rounded-tile border border-line bg-surface p-3">
            <p className="text-sm font-semibold">Estação {pad2(station)}</p>
            {config.ambos ? (
              <NumberPair
                numeros={numerosDaMaquina(machine)}
                numero={config.numero}
                referencia={config.referencia}
                onNumero={(numero) => patch(station, { ...config, numero })}
                onReferencia={(referencia) => patch(station, { ...config, referencia })}
              />
            ) : (
              <div className="grid gap-3">
                <div>
                  <p className="mb-1 text-xs font-semibold text-muted">Esquerda</p>
                  <NumberPair
                    numeros={numerosDaMaquina(machine)}
                    numero={config.esq.numero}
                    referencia={config.esq.referencia}
                    onNumero={(numero) => patch(station, { ...config, esq: { ...config.esq, numero } })}
                    onReferencia={(referencia) => patch(station, { ...config, esq: { ...config.esq, referencia } })}
                  />
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold text-muted">Direita</p>
                  <NumberPair
                    numeros={numerosDaMaquina(machine)}
                    numero={config.dir.numero}
                    referencia={config.dir.referencia}
                    onNumero={(numero) => patch(station, { ...config, dir: { ...config.dir, numero } })}
                    onReferencia={(referencia) => patch(station, { ...config, dir: { ...config.dir, referencia } })}
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}
      <button
        type="button"
        disabled={offDay}
        onClick={() => onSave(nome, escolhidas, grades)}
        className="mt-4 w-full rounded-tile bg-accent py-4 font-display text-3xl leading-none text-accent-ink disabled:opacity-50"
      >
        Abrir cor
      </button>
    </div>
  );
}

function StationsScreen({
  state,
  machine,
  offDay,
  onDownload,
  onEditar,
  onProduto,
  onOpen,
  onEscolherLado,
  ladoInicial = 0,
  onOpenOutro,
  onDeleteOutro,
  onSalvarTroca,
}: {
  state: State;
  machine: MachineId;
  offDay: boolean;
  onDownload: () => void;
  onEditar: () => void;
  onProduto: () => void;
  onOpen: (station: number) => void;
  onEscolherLado: (station: number, side: Side) => void;
  ladoInicial?: number;
  onOpenOutro: (outro: OutroMatriz) => void;
  onDeleteOutro: (id: string) => void;
  onSalvarTroca: (station: number, ambos: boolean, side: Side, numero: string, referencia: string) => boolean;
}) {
  const [pedindo, setPedindo] = useState("");
  const [acoes, setAcoes] = useState(false);
  const [troca, setTroca] = useState(false);
  const [ladoEstacao, setLadoEstacao] = useState(ladoInicial);
  const botaoAcoes = useRef<HTMLButtonElement>(null);
  const [menuTopo, setMenuTopo] = useState(0);
  const outros = state.outros.filter(
    (item) => outroVivo(item) && item.machine === machine && item.date === state.date && item.turno === state.turno,
  );
  function agir(fazer: () => void) {
    setAcoes(false);
    fazer();
  }
  const botoes = (
    <>
      <button
        type="button"
        onClick={() => agir(onDownload)}
        aria-label="Baixar ficha"
        className="grid size-12 place-items-center rounded-tile bg-accent text-accent-ink"
      >
        <ImageDown className="size-6 shrink-0" strokeWidth={2} />
      </button>
      <button
        type="button"
        onClick={() => agir(onEditar)}
        aria-label="Editar matrizes"
        className="grid size-12 place-items-center rounded-tile border border-line bg-white text-accent"
      >
        <IconeEditar />
      </button>
      <button
        type="button"
        onClick={() => agir(() => setTroca(true))}
        aria-label="Troca de matriz"
        className="grid size-12 place-items-center rounded-tile border border-line bg-white text-accent"
      >
        <IconeTroca />
      </button>
      <button
        type="button"
        onClick={() => agir(onProduto)}
        aria-label="Produto"
        className="grid size-12 place-items-center rounded-tile border border-line bg-white text-accent"
      >
        <Layers className="size-6 shrink-0" strokeWidth={2} />
      </button>
    </>
  );
  return (
    <>
      <div className="m-auto flex h-full min-h-0 w-full max-w-5xl items-stretch gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
          <div className="mx-auto w-fit shrink-0">
            <h2 className="text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</h2>
            <div className="mt-3 h-px w-full bg-[#b7c6d6]" />
          </div>
          <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(state.date)}</p>
          <div className="relative mt-5 min-h-0 flex-1">
          <button
            ref={botaoAcoes}
            type="button"
            aria-label="Abrir ações"
            onClick={() => {
              setMenuTopo(botaoAcoes.current?.getBoundingClientRect().top ?? 0);
              setAcoes(true);
            }}
            className={cx(
              "absolute -top-3 right-[-1.75rem] z-30 grid h-16 w-8 -translate-y-full place-items-center rounded-l-2xl border border-r-0 border-line bg-surface text-accent shadow-[0_4px_12px_rgba(29,42,58,0.12)] sm:right-[-2rem] lg:hidden",
              acoes && "hidden",
            )}
          >
            <ChevronLeft className="size-5" />
          </button>
          <div className="h-full overflow-y-auto">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {STATIONS.map((station) => {
          const config = state.stations[stationKey(machine, station)];
          const daEstacao = shiftEntries(state, machine).filter(
            (entry) => !entry.outroId && entry.station === station,
          );
          const perdasEsq = daEstacao.filter((entry) => entry.side === "esq").length;
          const perdasDir = daEstacao.filter((entry) => entry.side === "dir").length;
          const valor = (total: number) => (
            <span className={cx("mt-1 font-display text-lg leading-none tabular-nums", total > 0 ? "text-accent" : "text-muted")}>
              {total}
            </span>
          );
          return (
            <button
              key={station}
              type="button"
              onClick={() => {
                const config = state.stations[stationKey(machine, station)];
                if (matrizUnicaNoDia(state.date, config?.ambos)) onOpen(station);
                else setLadoEstacao(station);
              }}
              className="flex min-h-32 flex-col rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-2 py-3 text-center shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
            >
              <span className="font-display text-4xl leading-none">{pad2(station)}</span>
              <span className="mx-2 mt-2 h-px bg-[#b7c6d6]" />
              {config?.ambos ? (
                <span className="mt-2 flex flex-1 flex-col items-center justify-center px-1">
                  <span className="text-xs font-semibold tracking-wide text-muted">AMBOS</span>
                  <span className="mt-1 text-sm font-semibold leading-tight break-words">{textoMatriz(config, "esq")}</span>
                  {valor(perdasEsq + perdasDir)}
                </span>
              ) : (
                <span className="mt-2 grid flex-1 grid-cols-2">
                  <span className="flex flex-col items-center px-1">
                    <span className="text-xs font-semibold tracking-wide text-muted">ESQ</span>
                    <span className="mt-1 text-sm font-semibold leading-tight break-words">{textoMatriz(config, "esq")}</span>
                    {valor(perdasEsq)}
                  </span>
                  <span className="flex flex-col items-center border-l border-[#b7c6d6] px-1">
                    <span className="text-xs font-semibold tracking-wide text-muted">DIR</span>
                    <span className="mt-1 text-sm font-semibold leading-tight break-words">{textoMatriz(config, "dir")}</span>
                    {valor(perdasDir)}
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {outros.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-semibold text-muted">Trocas neste turno</p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {outros.map((outro) => {
              const count = shiftEntries(state, machine).filter((entry) => entry.outroId === outro.id).length;
              const lugar = outro.station >= 1 ? `Estação ${pad2(outro.station)}` : "Sem estação";
              const lado = outro.ambos ? "Ambos os lados" : SIDE_LABEL[outro.side];
              return (
                <div
                  key={outro.id}
                  className="flex min-h-32 flex-col rounded-tile border border-accent bg-surface p-3"
                >
                  <button type="button" onClick={() => onOpenOutro(outro)} className="flex flex-1 flex-col text-left">
                    <span className="text-sm font-semibold text-accent">Troca</span>
                    <span className="mt-1 font-display text-3xl leading-none">{lugar}</span>
                    <span className="mt-1 text-base font-semibold leading-snug">
                      {numeroLimpo(outro.numero) || "—"}
                      {outro.referencia ? ` · ${outro.referencia}` : ""}
                    </span>
                    <span className="text-sm text-muted">{lado}</span>
                    <span className={cx("mt-auto pt-3 font-display text-xl leading-none", count > 0 ? "text-accent" : "text-muted")}>
                      {count > 0 ? `${count} ${count === 1 ? "perda" : "perdas"}` : "Sem perda"}
                    </span>
                  </button>
                  {offDay ? null : pedindo === outro.id ? (
                    <span className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <span>{count > 0 ? `Excluir esta troca e ${count} perdas?` : "Excluir esta troca?"}</span>
                      <button type="button" onClick={() => setPedindo("")} className="font-semibold text-muted">
                        Não
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPedindo("");
                          onDeleteOutro(outro.id);
                        }}
                        className="rounded-full bg-[#9b3a34] px-3 py-1 font-semibold text-white"
                      >
                        Excluir
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPedindo(outro.id)}
                      className="mt-2 self-start text-sm font-semibold text-[#9b3a34]"
                    >
                      Excluir
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
          </div>
        </div>
        </div>
        <div className="hidden shrink-0 flex-col gap-2 lg:flex">{botoes}</div>
      </div>
      {acoes ? (
        <>
          <div className="fixed inset-0 z-[60] bg-black/25 lg:hidden" onClick={() => setAcoes(false)} />
          <div
            className="fixed right-0 z-[70] flex w-max max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-l-3xl border border-r-0 border-line bg-surface p-3 shadow-xl lg:hidden"
            style={{ top: menuTopo }}
          >
            <button type="button" onClick={() => agir(onDownload)} className="flex items-center gap-3 rounded-tile bg-accent px-3 py-3 text-left text-accent-ink">
              <ImageDown className="size-6 shrink-0" strokeWidth={2} />
              <span className="font-display text-2xl leading-none">Baixar ficha</span>
            </button>
            <button type="button" onClick={() => agir(onEditar)} className="flex items-center gap-3 rounded-tile border border-line bg-white px-3 py-3 text-left">
              <IconeEditar />
              <span className="font-display text-2xl leading-none">Editar matrizes</span>
            </button>
            <button type="button" onClick={() => agir(() => setTroca(true))} className="flex items-center gap-3 rounded-tile border border-line bg-white px-3 py-3 text-left">
              <IconeTroca />
              <span className="font-display text-2xl leading-none">Troca de matriz</span>
            </button>
            <button type="button" onClick={() => agir(onProduto)} className="flex items-center gap-3 rounded-tile border border-line bg-white px-3 py-3 text-left">
              <Layers className="size-6 shrink-0" strokeWidth={2} />
              <span className="font-display text-2xl leading-none">Produto</span>
            </button>
          </div>
        </>
      ) : null}
      {troca ? (
        <TrocaPopup
          machine={machine}
          offDay={offDay}
          onFechar={() => setTroca(false)}
          onSave={onSalvarTroca}
        />
      ) : null}
      {ladoEstacao > 0 ? (
        <LadoPopup
          config={state.stations[stationKey(machine, ladoEstacao)]}
          onFechar={() => setLadoEstacao(0)}
          onEscolher={(side) => {
            const station = ladoEstacao;
            setLadoEstacao(0);
            onEscolherLado(station, side);
          }}
        />
      ) : null}
    </>
  );
}

function LadoPopup({
  config,
  onFechar,
  onEscolher,
}: {
  config: StationConfig | undefined;
  onFechar: () => void;
  onEscolher: (side: Side) => void;
}) {
  useFecharTeclado(true, onFechar);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onFechar}>
      <div
        data-teclado=""
        className="w-full max-w-md rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-center font-display text-4xl leading-none text-accent">Escolha o lado:</p>
        <div className="mt-5 grid gap-2">
          {SIDES.map((side) => (
            <button
              key={side}
              type="button"
              onClick={() => onEscolher(side)}
              className="rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-4 py-4 text-center shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
            >
              <span className="block font-display text-3xl leading-none">{SIDE_LABEL[side]}</span>
              <span className="mt-2 block text-base font-semibold">{textoMatriz(config, side)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function TrocaPopup({
  machine,
  offDay,
  onFechar,
  onSave,
}: {
  machine: MachineId;
  offDay: boolean;
  onFechar: () => void;
  onSave: (station: number, ambos: boolean, side: Side, numero: string, referencia: string) => boolean;
}) {
  const [passo, setPasso] = useState<"estacao" | "lado" | "numero">("estacao");
  const [station, setStation] = useState(0);
  const [ambos, setAmbos] = useState(false);
  const [side, setSide] = useState<Side>("esq");
  const [numero, setNumero] = useState("");
  const [referencia, setReferencia] = useState("");
  const [falha, setFalha] = useState("");
  useFecharTeclado(true, onFechar);

  function salvar() {
    const temNumero = Boolean(numeroLimpo(numero));
    const temReferencia = Boolean(referenciaLimpa(referencia));
    if (!temNumero && !temReferencia) {
      setFalha("Informe a numeração e a referência.");
      return;
    }
    if (temNumero && !temReferencia) {
      setFalha("Falta a referência.");
      return;
    }
    if (!temNumero && temReferencia) {
      setFalha("Falta a numeração.");
      return;
    }
    if (offDay) {
      setFalha("Dia fechado.");
      return;
    }
    if (onSave(station, ambos, side, numero, referencia)) onFechar();
  }

  const passoIndice = passo === "estacao" ? 0 : passo === "lado" ? 1 : 2;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onFechar}>
      <div
        data-teclado=""
        className="flex h-[32rem] max-h-[78dvh] w-full max-w-lg flex-col rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-center font-display text-4xl leading-none text-accent">Troca de matriz</p>
        <div className="relative mt-5 min-h-0 flex-1 overflow-hidden">
          <div
            className="flex h-full w-full transition-transform duration-300 ease-out"
            style={{ transform: `translateX(-${passoIndice * 100}%)` }}
          >
            <div className="flex h-full w-full shrink-0 basis-full items-center overflow-hidden px-6">
              <div className="w-full rounded-[1.25rem] border border-[#d5dee8] bg-[#f2f2f2] px-3 py-4">
                <p className="text-center font-display text-3xl leading-none text-accent">Estação</p>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {STATIONS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        setStation(item);
                        setPasso("lado");
                      }}
                      className="rounded-2xl border border-[#d5dee8] bg-surface py-4 font-display text-3xl leading-none shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
                    >
                      {pad2(item)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex h-full w-full shrink-0 basis-full items-center overflow-hidden px-6">
              <div className="w-full rounded-[1.25rem] border border-[#d5dee8] bg-[#f2f2f2] px-3 py-4">
                <p className="text-center font-display text-3xl leading-none text-accent">Lado</p>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAmbos(true);
                      setPasso("numero");
                    }}
                    className="rounded-2xl border border-[#d5dee8] bg-surface py-4 font-display text-3xl leading-none"
                  >
                    Matriz única
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAmbos(false);
                      setSide("esq");
                      setPasso("numero");
                    }}
                    className="rounded-2xl border border-[#d5dee8] bg-surface py-4 font-display text-3xl leading-none"
                  >
                    Esquerda
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAmbos(false);
                      setSide("dir");
                      setPasso("numero");
                    }}
                    className="rounded-2xl border border-[#d5dee8] bg-surface py-4 font-display text-3xl leading-none"
                  >
                    Direita
                  </button>
                </div>
              </div>
            </div>
            <div className="flex h-full w-full shrink-0 basis-full items-center overflow-hidden px-6">
              <div className="w-full rounded-[1.25rem] border border-[#d5dee8] bg-[#f2f2f2] px-3 py-4">
                <div className="mx-auto w-fit">
                  <p className="text-center font-display text-3xl leading-none text-accent">Numeração</p>
                  <div className="mt-2 h-px w-full bg-[#b7c6d6]" />
                </div>
                <p className="mt-2 text-center font-display text-2xl leading-none text-fg">
                  Estação {pad2(station)} · {ambos ? "Sem lados" : SIDE_LABEL[side]}
                </p>
                <div className="mt-3">
                  <NumberPair numeros={numerosDaMaquina(machine)} numero={numero} referencia={referencia} onNumero={setNumero} onReferencia={setReferencia} />
                </div>
                {falha ? <p className="mt-3 text-center text-sm font-semibold text-no">{falha}</p> : null}
              </div>
            </div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onFechar} className="rounded-2xl bg-no py-3 text-sm font-semibold text-no-ink">
            Cancelar
          </button>
          <button
            type="button"
            disabled={passo !== "numero"}
            onClick={salvar}
            className="rounded-2xl bg-ok py-3 text-sm font-semibold text-ok-ink disabled:opacity-40"
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}

function textoMatriz(config: StationConfig | undefined, side: Side) {
  const slot = activeMatrix(config, side);
  if (!slot?.numero) return "—";
  const referencia = referenciaLimpa(slot.referencia);
  return referencia ? `Nº ${slot.numero} · ${referencia}` : `Nº ${slot.numero}`;
}

function SideScreen({
  state,
  machine,
  station,
  onChoose,
  outroId = "",
  corId = "",
}: {
  state: State;
  machine: MachineId;
  station: number;
  offDay: boolean;
  onChoose: (side: Side) => void;
  outroId?: string;
  corId?: string;
}) {
  const outro = state.outros.find((item) => item.id === outroId);
  const cor = state.cores.find((item) => item.id === corId);
  const config = cor?.grades[String(station)] ?? state.stations[stationKey(machine, station)];
  const primeira = coresDaMaquina(state, machine)[0];
  const rows = shiftEntries(state, machine).filter((entry) =>
    outroId
      ? entry.outroId === outroId
      : !entry.outroId &&
        entry.station === station &&
        (!corId || entry.corId === corId || (!entry.corId && corId === primeira?.id)),
  );
  const troca = outro ? [outro.numero, outro.referencia].filter(Boolean).join(" · ") : "";
  return (
    <div>
      <div className="grid gap-3 md:grid-cols-2">
        {SIDES.map((side) => {
          const count = rows.filter((entry) => entry.side === side).length;
          const matrix = outro ? troca : describeMatrix(config, side);
          return (
            <button
              key={side}
              type="button"
              onClick={() => onChoose(side)}
              className="flex items-center justify-between rounded-tile border border-line bg-surface px-5 py-6 text-left"
            >
              <span>
                <span className="block font-display text-5xl leading-none">
                  {SIDE_LABEL[side]}
                </span>
                {matrix ? <span className="mt-2 block text-base text-muted">{matrix}</span> : null}
              </span>
              <span className="font-display text-4xl leading-none tabular-nums text-accent">
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const GRUPOS_PROBLEMA: { titulo: string; ids: string[] }[] = [
  { titulo: "Contaminação", ids: ["contaminacao-material", "contaminacao-molde", "contaminacao-cor", "contaminacao-injetor", "contaminacao-rabicho"] },
  { titulo: "Amassado", ids: ["amassado-mp", "amassado-valvula", "amassado-desmoldante"] },
  { titulo: "Reticulação", ids: ["alta-reticulacao", "baixa-reticulacao"] },
  { titulo: "Tamanho", ids: ["tamanho-menor", "tamanho-menor-ajuste", "tamanho-maior", "cabedal-menor"] },
  { titulo: "Carga", ids: ["excesso-carga", "falta-corpo"] },
  { titulo: "Gás", ids: ["gas-aberto", "gas-sola", "gas-gaspea"] },
  { titulo: "Acabamento", ids: ["manchas", "sujeira", "tonalidade", "falha-textura", "rebarba", "peca-rasgada"] },
  { titulo: "Forma", ids: ["pezinho", "contra-pe", "corte-injecao", "falta-desmoldante"] },
  { titulo: "Máquina", ids: ["falta-energia", "manutencao"] },
];

function nomeQuebravel(nome: string) {
  const partes = nome.split(/(\/|-|–)/);
  return partes.map((parte, index) => (
    <span key={`${parte}-${index}`}>
      {parte}
      {parte === "/" || parte === "-" || parte === "–" ? <wbr /> : null}
    </span>
  ));
}

function problemasAgrupados() {
  const porId = new Map(PROBLEMS.filter((problem) => problem.id !== "contaminacao").map((problem) => [problem.id, problem]));
  const usados = new Set<string>();
  const grupos = GRUPOS_PROBLEMA.map((grupo) => {
    const itens = grupo.ids.flatMap((id) => {
      const problem = porId.get(id);
      if (!problem) return [];
      usados.add(id);
      return [problem];
    });
    return { titulo: grupo.titulo, itens };
  }).filter((grupo) => grupo.itens.length > 0);
  const resto = [...porId.values()].filter((problem) => !usados.has(problem.id));
  if (resto.length > 0) grupos.push({ titulo: "Outros", itens: resto });
  return grupos;
}

function ProblemsScreen({
  state,
  machine,
  station,
  side,
  offDay,
  onSave,
  outroId = "",
  bloqueioRef,
  onDescartar,
  onFicar,
  onEstacoes,
  onLados,
}: {
  state: State;
  machine: MachineId;
  station: number;
  side: Side;
  offDay: boolean;
  onSave: (alvos: Record<string, number>) => boolean;
  outroId?: string;
  bloqueioRef: MutableRefObject<(() => void) | null>;
  onDescartar: () => void;
  onFicar: () => void;
  onEstacoes: () => void;
  onLados: () => void;
}) {
  const outro = state.outros.find((item) => item.id === outroId);
  const config = state.stations[stationKey(machine, station)];
  const rows = shiftEntries(state, machine).filter((entry) => {
    if (outroId) return entry.outroId === outroId && entry.side === side;
    return !entry.outroId && entry.station === station && entry.side === side;
  });
  const counts = new Map<string, number>();
  for (const entry of rows) counts.set(entry.problem, (counts.get(entry.problem) ?? 0) + 1);
  const base = PROBLEMS.map((problem) => `${problem.id}:${counts.get(problem.id) ?? 0}`).join("|");
  const [campos, setCampos] = useState<Record<string, Campo>>(() => camposDasContagens(counts));
  const [aviso, setAviso] = useState(false);
  const [salvo, setSalvo] = useState(false);
  const [abertos, setAbertos] = useState<string[]>([]);
  const sujo = PROBLEMS.some((problem) => Number(campos[problem.id]?.texto ?? 0) !== (counts.get(problem.id) ?? 0));

  useEffect(() => {
    if (sujo) return;
    setCampos(camposDasContagens(counts));
  }, [base]);

  useEffect(() => {
    bloqueioRef.current = sujo && !offDay ? () => setAviso(true) : null;
    return () => {
      bloqueioRef.current = null;
    };
  }, [sujo, offDay, bloqueioRef]);

  const unica = matrizUnicaNoDia(state.date, outro ? outro.ambos : Boolean(config?.ambos));
  const titulo = outro
    ? textoMatriz({ ...emptyConfig(), numero: outro.numero, referencia: outro.referencia, ambos: true }, "esq")
    : textoMatriz(config, side);
  const lugar = unica ? `Estação ${pad2(station)}` : `Estação ${pad2(station)} · ${SIDE_LABEL[side]}`;

  function salvar() {
    if (offDay) return;
    const alvos: Record<string, number> = {};
    for (const problem of PROBLEMS) alvos[problem.id] = Number(campos[problem.id]?.texto) || 0;
    if (!onSave(alvos)) return;
    setSalvo(true);
  }

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-5xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
      <div className="mx-auto w-fit shrink-0">
        <p className="text-center font-display text-4xl leading-none tracking-wide text-accent">{titulo}</p>
        <div className="mt-2 h-px w-full bg-[#b7c6d6]" />
      </div>
      <p className="mt-2 shrink-0 text-center font-display text-2xl leading-none text-fg">{lugar}</p>
      {offDay ? <p className="mt-2 shrink-0 text-center text-sm font-semibold text-accent">Dia fechado.</p> : null}
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-4">
          {problemasAgrupados().map((grupo) => {
            const aberto = abertos.includes(grupo.titulo);
            return (
              <section key={grupo.titulo} className="overflow-hidden rounded-2xl border border-[#d5dee8] bg-[#f2f2f2]">
                <button
                  type="button"
                  aria-expanded={aberto}
                  onClick={() =>
                    setAbertos((atual) =>
                      atual.includes(grupo.titulo) ? atual.filter((item) => item !== grupo.titulo) : [...atual, grupo.titulo],
                    )
                  }
                  className="relative w-full px-3 py-3"
                >
                  <span className="font-display text-2xl leading-none">{grupo.titulo}</span>
                  <ChevronDown className={cx("absolute top-1/2 right-3 size-5 -translate-y-1/2 transition", aberto && "rotate-180")} />
                </button>
                {aberto ? (
                  <div className="grid grid-cols-3 gap-2 px-2 pb-2">
                    {grupo.itens.map((problem) => {
                      const campo = campos[problem.id] ?? campoInicial(counts.get(problem.id) ?? 0);
                      return (
                        <div
                          key={problem.id}
                          className="flex min-h-24 flex-col items-center justify-between gap-2 rounded-2xl border border-[#d5dee8] bg-surface px-2 py-2 text-center"
                        >
                          <p className="w-full text-xs font-semibold leading-snug break-normal sm:text-sm">{nomeQuebravel(problem.name)}</p>
                          <input
                            inputMode="numeric"
                            value={campo.texto}
                            aria-label={problem.name}
                            disabled={offDay}
                            onChange={(event) => {
                              const digitos = event.target.value.replace(/\D/g, "").slice(0, 4);
                              const n = Number(digitos) || 0;
                              setCampos((atual) => ({ ...atual, [problem.id]: { texto: String(n), modo: "total", ancora: n, digitos } }));
                            }}
                            className="h-10 w-16 shrink-0 rounded-xl border border-[#d5dee8] bg-[#f2f2f2] text-center font-display text-2xl leading-none tabular-nums"
                          />
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      </div>
      <button
        type="button"
        disabled={offDay}
        onClick={salvar}
        className="mt-4 w-full shrink-0 rounded-2xl bg-ok py-4 font-display text-3xl leading-none text-ok-ink disabled:opacity-50"
      >
        Salvar
      </button>
      {aviso ? (
        <AvisoSair
          onFicar={() => {
            setAviso(false);
            onFicar();
          }}
          onSair={() => {
            setAviso(false);
            bloqueioRef.current = null;
            onDescartar();
          }}
        />
      ) : null}
      {salvo ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6">
          <div className="w-full max-w-sm rounded-3xl bg-white px-6 py-6 text-center shadow-xl">
            <p className="text-lg font-semibold">Apontamentos salvos.</p>
            <p className="mt-2 text-base text-muted">Deseja voltar?</p>
            <div className={cx("mt-5 grid gap-2", unica ? "grid-cols-1" : "grid-cols-2")}>
              <button type="button" onClick={onEstacoes} className="rounded-2xl bg-[#f3f6fb] py-3 text-sm font-semibold">
                Estações
              </button>
              {unica ? null : (
                <button type="button" onClick={onLados} className="rounded-2xl bg-[#2457b8] py-3 text-sm font-semibold text-white">
                  Lados
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function camposDasContagens(counts: Map<string, number>): Record<string, Campo> {
  const campos: Record<string, Campo> = {};
  for (const problem of PROBLEMS) campos[problem.id] = campoInicial(counts.get(problem.id) ?? 0);
  return campos;
}

function AskScreen({
  machine,
  onEdit,
  onSkip,
  onTrocar,
}: {
  machine: MachineId;
  onEdit: () => void;
  onSkip: () => void;
  onTrocar: () => void;
}) {
  return (
    <div>
      <h2 className="font-display text-4xl leading-none">{machine}</h2>
      <button
        type="button"
        onClick={onTrocar}
        className="mt-4 text-sm font-semibold text-accent"
      >
        Trocar de máquina
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="mt-4 w-full rounded-tile bg-accent py-4 font-display text-3xl leading-none text-accent-ink"
      >
        Sim, editar
      </button>
      <button
        type="button"
        onClick={onSkip}
        className="mt-3 w-full rounded-tile border border-line bg-surface py-4 text-base font-semibold"
      >
        Agora não
      </button>
    </div>
  );
}

function numerosDoProduto(produto: ProdutoCatalogo | undefined) {
  if (!produto) return [];
  const unicos = [...new Set(produto.caixas.map((caixa) => caixa.numero).filter(Boolean))];
  return unicos.sort((a, b) => {
    const ia = NUMEROS_MATRIZ.indexOf(a as (typeof NUMEROS_MATRIZ)[number]);
    const ib = NUMEROS_MATRIZ.indexOf(b as (typeof NUMEROS_MATRIZ)[number]);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
}

function numerosDaMaquina(machine: MachineId) {
  const catalogo = lerCatalogoLocal();
  const ligacao = (catalogo.ligacoes ?? []).find((item) => item.machine === machine);
  if (!ligacao) return [];
  return numerosDoProduto(catalogo.produtos.find((item) => item.id === ligacao.produtoId));
}

function produtoSalvo(machine: MachineId) {
  const catalogo = lerCatalogoLocal();
  const id = (catalogo.ligacoes ?? []).find((item) => item.machine === machine)?.produtoId ?? "";
  return catalogo.produtos.some((item) => item.id === id) ? id : "";
}

function MatrixGradeScreen({
  state,
  machine,
  grades,
  escolher = false,
  onVoltar,
  onSave,
}: {
  state: State;
  machine: MachineId;
  grades?: Record<string, StationConfig>;
  escolher?: boolean;
  onVoltar?: () => void;
  onSave: (configs: StationConfig[]) => void;
}) {
  const [drafts, setDrafts] = useState<StationConfig[]>(() =>
    STATIONS.map((station) => grades?.[String(station)] ?? state.stations[stationKey(machine, station)] ?? emptyConfig()),
  );
  const [falhas, setFalhas] = useState<string[]>([]);
  const [catalogo, setCatalogo] = useState(() => lerCatalogoLocal());
  const [produtoId, setProdutoId] = useState(() => (escolher ? "" : produtoSalvo(machine)));
  const produto = catalogo.produtos.find((item) => item.id === produtoId);
  const permitidos = numerosDoProduto(produto);

  function escolherProduto(id: string) {
    const proximo = definirProdutoDaMaquina(lerCatalogoLocal(), machine, id);
    salvarCatalogoLocal(proximo);
    setCatalogo(proximo);
    setProdutoId(id);
    void pushApontamentos({ data: { catalogo: proximo } }).catch(() => undefined);
    if (escolher) onVoltar?.();
  }

  function patch(index: number, next: StationConfig) {
    setDrafts((current) => current.map((item, itemIndex) => (itemIndex === index ? next : item)));
  }

  function salvar() {
    const avisos: string[] = [];
    drafts.forEach((draft, index) => {
      const estacao = `Estação ${pad2(index + 1)}`;
      const pares = draft.ambos
        ? [[estacao, draft.numero, draft.referencia] as const]
        : [
            [`${estacao}, esquerda`, draft.esq.numero, draft.esq.referencia] as const,
            [`${estacao}, direita`, draft.dir.numero, draft.dir.referencia] as const,
          ];
      for (const [lugar, numero, referencia] of pares) {
        const temNumero = Boolean(numeroLimpo(numero));
        const temReferencia = Boolean(referenciaLimpa(referencia));
        if (temNumero && !temReferencia) avisos.push(`${lugar}: falta a referência.`);
        if (!temNumero && temReferencia) avisos.push(`${lugar}: falta a numeração.`);
        if (temNumero && !permitidos.includes(numeroLimpo(numero))) avisos.push(`${lugar}: número fora do produto.`);
      }
    });
    if (avisos.length > 0) {
      setFalhas(avisos);
      return;
    }
    onSave(drafts);
  }

  if (!produto) {
    return (
      <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col">
        <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
          <p className="shrink-0 text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</p>
          <div className="mx-auto mt-5 min-h-0 w-full max-w-md flex-1 overflow-y-auto rounded-[1.25rem] border border-[#d5dee8] bg-[#f2f2f2] px-3 py-4">
            <p className="text-center font-display text-3xl leading-none text-accent">Selecione o produto:</p>
            {catalogo.produtos.length === 0 ? (
              <p className="mt-4 text-center text-base text-muted">Nenhum produto. Cadastre em Configurações.</p>
            ) : (
              <div className="mt-4 grid gap-2">
                {catalogo.produtos.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => escolherProduto(item.id)}
                    className="rounded-2xl border border-[#d5dee8] bg-surface px-4 py-4 text-center font-display text-3xl leading-none shadow-[0_4px_10px_rgba(29,42,58,0.08)]"
                  >
                    {item.codigo}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-5xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
      <div className="mx-auto w-fit shrink-0">
        <p className="text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</p>
        <div className="mt-3 h-px w-full bg-[#b7c6d6]" />
      </div>
      <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none text-fg">{produto.codigo}</p>
      <div className="mt-5 min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-2 md:grid-cols-2">
        {STATIONS.map((station, index) => {
          const draft = drafts[index] ?? emptyConfig();
          const lado = (titulo: string, numero: string, referencia: string, onNumero: (valor: string) => void, onReferencia: (valor: string) => void) => (
            <div>
              <div className="mx-auto mb-2 w-fit">
                <p className="text-center text-base font-semibold text-muted">{titulo}</p>
                <div className="mt-1 h-px w-full bg-[#b7c6d6]" />
              </div>
              <NumberPair
                vertical
                numeros={permitidos}
                numero={numero}
                referencia={referencia}
                onNumero={onNumero}
                onReferencia={onReferencia}
              />
            </div>
          );
          return (
            <section key={station} className="rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 shadow-[0_4px_10px_rgba(29,42,58,0.08)]">
              <div className="mx-auto w-fit">
                <p className="text-center font-display text-3xl leading-none">Estação {pad2(station)}</p>
                <div className="mt-2 h-px w-full bg-[#b7c6d6]" />
              </div>
              <div className="mt-3 flex items-center justify-center gap-3">
                <span className="text-sm font-semibold text-muted">Sem lados</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.ambos}
                  aria-label={`Matriz única na estação ${station}`}
                  onClick={() => patch(index, { ...draft, ambos: !draft.ambos })}
                  className={cx("relative h-7 w-12 shrink-0 rounded-full", draft.ambos ? "bg-accent" : "bg-[#d5dee8]")}
                >
                  <span className={cx("absolute top-1 size-5 rounded-full bg-white shadow-sm", draft.ambos ? "left-6" : "left-1")} />
                </button>
              </div>
              {draft.ambos ? (
                <div className="mx-auto mt-3 max-w-xs">
                  {lado(
                    "Sem lados",
                    draft.numero,
                    draft.referencia,
                    (numero) => patch(index, { ...draft, numero }),
                    (referencia) => patch(index, { ...draft, referencia }),
                  )}
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-2">
                  <div className="pr-2">
                    {lado(
                      "Esquerda",
                      draft.esq.numero,
                      draft.esq.referencia,
                      (numero) => patch(index, { ...draft, esq: { ...draft.esq, numero } }),
                      (referencia) => patch(index, { ...draft, esq: { ...draft.esq, referencia } }),
                    )}
                  </div>
                  <div className="border-l border-[#b7c6d6] pl-2">
                    {lado(
                      "Direita",
                      draft.dir.numero,
                      draft.dir.referencia,
                      (numero) => patch(index, { ...draft, dir: { ...draft.dir, numero } }),
                      (referencia) => patch(index, { ...draft, dir: { ...draft.dir, referencia } }),
                    )}
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>
      </div>
      <button
        type="button"
        onClick={salvar}
        className="mt-4 w-full shrink-0 rounded-2xl bg-ok py-4 font-display text-3xl leading-none text-ok-ink"
      >
        Salvar grade
      </button>
      {falhas.length > 0 ? (
        <div
          className="fixed inset-0 z-50 grid place-items-end bg-black/40 p-3 sm:place-items-center"
          onClick={(event) => {
            if (event.target === event.currentTarget) setFalhas([]);
          }}
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
            <p className="text-lg font-semibold">Não salvei a grade</p>
            <p className="mt-1 text-sm text-muted">Número e referência andam juntos. Os dois vazios significam estação sem molde.</p>
            <ul className="mt-3 grid gap-1 text-sm font-semibold">
              {falhas.map((aviso) => (
                <li key={aviso}>{aviso}</li>
              ))}
            </ul>
            <button type="button" onClick={() => setFalhas([])} className="mt-4 w-full rounded-2xl bg-accent py-3 text-sm font-semibold text-accent-ink">
              Entendi
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function opcoesComAtual(lista: readonly string[], atual: string) {
  if (!atual || lista.includes(atual)) return lista;
  return [atual, ...lista];
}

function NumberPair({
  numero,
  referencia,
  numeros,
  vertical = false,
  onNumero,
  onReferencia,
}: {
  numero: string;
  referencia: string;
  numeros?: readonly string[];
  vertical?: boolean;
  onNumero: (value: string) => void;
  onReferencia: (value: string) => void;
}) {
  const numeroAtual = numeroLimpo(numero);
  const referenciaAtual = referenciaLimpa(referencia);
  const base = numeros ?? NUMEROS_MATRIZ;
  const lista = opcoesComAtual(base, numeros ? "" : numeroAtual).filter(Boolean);
  const numerosOpcoes = numeroAtual && !lista.includes(numeroAtual) ? [numeroAtual, ...lista] : lista;
  const referencias = opcoesComAtual(REFERENCIAS_MATRIZ, referenciaAtual);
  const campo =
    "w-full appearance-none rounded-tile border border-line bg-surface-2 px-3 py-3 text-base text-fg";

  return (
    <div className={cx("grid gap-2", vertical ? "grid-cols-1" : "grid-cols-2")}>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold text-muted">Numeração</span>
        <ListaSelect
          value={numeroAtual}
          onChange={onNumero}
          options={[{ value: "", label: "—" }, ...numerosOpcoes.map((item) => ({ value: item, label: item }))]}
          className={campo}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold text-muted">Referência</span>
        <ListaSelect
          value={referenciaAtual}
          onChange={onReferencia}
          options={[{ value: "", label: "—" }, ...referencias.map((item) => ({ value: item, label: item }))]}
          className={campo}
        />
      </label>
    </div>
  );
}
