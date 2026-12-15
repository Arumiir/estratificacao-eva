import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { cx, Girando, paresDasEntradas, percentualPerda, textoPercentual } from "@/components/comum";
import { InstallPrompt } from "@/components/install-prompt";
import { UpdateNotice } from "@/components/update-notice";
import { Boxes, ChevronLeft, ChevronDown, ClipboardList, Clock, Columns2, House, Layers, LayoutDashboard, Menu, Moon, Scale, Settings, Sun, Sunset, TriangleAlert } from "lucide-react";
import {
  MAQUINAS_PISO,
  ladosAtivos,
  maquinaBase,
  normalizarAtivos,
  variantesDe,
  STATIONS,
  activeMatrix,
  aplicarMatriz,
  apontamentoBloqueado,
  coresDaMaquina,
  dentroDaJanela,
  formatDateBR,
  inShift,
  loadState,
  machineHasMatrices,
  numeroLimpo,
  referenciaLimpa,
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
  diaAnterior,
  gradeVisivel,
  guardarCorte,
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
  type DiaHerdado,
} from "@/lib/perdas";
import { assinaturaCatalogo, juntarCatalogo, lerCatalogoLocal, salvarCatalogoLocal, type CatalogoSync } from "@/lib/catalogo-sync";
import { enviarPlanilha, pullApontamentos, pullCatalogo, pullHoras, pushApontamentos } from "@/lib/apontamentos.functions";
import { tecladoAberto } from "@/components/teclado-estado";
import { juntarHoras, lerHorasLocal, salvarHorasLocal, type HorasDia } from "@/lib/horas-sync";

type Papel = "preparador" | "lider";
const SheetScreen = lazy(() => import("@/components/painel").then((mod) => ({ default: mod.SheetScreen })));
const FechamentoTurno = lazy(() => import("@/components/fechamento").then((mod) => ({ default: mod.FechamentoTurno })));
const AcompanhamentoHoras = lazy(() => import("@/components/AcompanhamentoHoras").then((mod) => ({ default: mod.AcompanhamentoHoras })));
const Complemento = lazy(() => import("@/components/complemento").then((mod) => ({ default: mod.Complemento })));
const telasApontamento = () => import("@/components/telas-apontamento");
const ProducaoScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.ProducaoScreen })));
const AskScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.AskScreen })));
const MatrixGradeScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.MatrixGradeScreen })));
const StationsScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.StationsScreen })));
const SideScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.SideScreen })));
const ProblemsScreen = lazy(() => telasApontamento().then((mod) => ({ default: mod.ProblemsScreen })));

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
  | { kind: "machines" }
  | { kind: "modelo"; machine: MaquinaPiso }
  | { kind: "ask"; machine: MachineId }
  | { kind: "matrices"; machine: MachineId; corId?: string; diaria?: boolean; escolher?: boolean }
  | { kind: "producao"; machine: MachineId }
  | { kind: "stations"; machine: MachineId; corId?: string; lado?: number }
  | { kind: "side"; machine: MachineId; station: number; outroId?: string; corId?: string }
  | { kind: "problems"; machine: MachineId; station: number; side: Side; outroId?: string; corId?: string }
  | { kind: "sheet"; machine: MachineId | null }
  | { kind: "fechamento" }
  | { kind: "horas" }
  | { kind: "complemento" }
  | { kind: "config" };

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
  const [anteriores, setAnteriores] = useState<DiaHerdado[]>([]);
  const anterioresRef = useRef<DiaHerdado[]>([]);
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
    if (!state?.date) return;
    const primeiro = diaAnterior(state.date);
    const segundo = diaAnterior(primeiro);
    let vivo = true;
    void (async () => {
      const pacotes: DiaHerdado[] = [];
      for (const date of [segundo, primeiro]) {
        try {
          const remote = await pullApontamentos({ data: { date, selo: "" } });
          pacotes.push({ date, stations: remote.grades ?? {}, outros: remote.outros ?? [] });
        } catch {
          /* o dia anterior entra quando a rede responder */
        }
      }
      if (!vivo) return;
      anterioresRef.current = pacotes;
      setAnteriores(pacotes);
    })();
    return () => {
      vivo = false;
    };
  }, [state?.date]);

  useEffect(() => {
    if (!state) return;
    if (!synced.current) synced.current = new Set();
    const known = synced.current;
    const visiveis = gradeVisivel(state.stations, state.outros, state.date, state.turno, anterioresRef.current);
    const stamped = state.entries.map((entry) =>
      podeAlterarApontamento(entry) ? aplicarMatriz(entry, { ...state, stations: visiveis }) : entry,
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
  }, [state, ligado, anteriores]);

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
      podeAlterarApontamento(entry) ? aplicarMatriz(entry, { ...current, stations: gradeVisivel(stations, current.outros, current.date, current.turno, anterioresRef.current) }) : entry,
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

  return { state, anteriores, commit, read: () => ref.current, refresh, cloud, resendExcel, releaseHold, markGrades, holdRemovals };
}

function destinoDaMaquina(current: State, machine: MachineId): Screen {
  return machineHasMatrices(current, machine) ? { kind: "stations", machine } : { kind: "ask", machine };
}

function screenKey(screen: Screen): string {
  switch (screen.kind) {
    case "papel":
      return "papel";
    case "machines":
      return "machines";
    case "modelo":
      return `modelo-${screen.machine}`;
    case "ask":
      return `ask-${screen.machine}`;
    case "matrices":
      return `matrices-${screen.machine}-${screen.corId ?? ""}-${screen.diaria ? "dia" : ""}-${screen.escolher ? "produto" : ""}`;
    case "producao":
      return `producao-${screen.machine}`;
    case "stations":
      return `stations-${screen.machine}-${screen.corId ?? ""}-${screen.lado ?? ""}`;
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
    case "complemento":
      return "complemento";
    case "config":
      return "config";
  }
}

function machineFrom(screen: Screen): MachineId | null {
  if (
    screen.kind === "papel" ||
    screen.kind === "machines" ||
    screen.kind === "fechamento" ||
    screen.kind === "horas" ||
    screen.kind === "complemento" ||
    screen.kind === "config"
  ) {
    return null;
  }
  return screen.machine;
}

export function EstratificacaoApp() {
  const { state: bruto, anteriores, commit, read, refresh, cloud, releaseHold, markGrades, holdRemovals } = usePerdas();
  const state = bruto ? { ...bruto, stations: gradeVisivel(bruto.stations, bruto.outros, bruto.date, bruto.turno, anteriores) } : bruto;
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [sessaoReady, setSessaoReady] = useState(false);
  const [stack, setStack] = useState<Screen[]>([{ kind: "papel" }]);
  const [dir, setDir] = useState<"forward" | "back">("forward");
  const [banner, setBanner] = useState<Banner | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [rolou, setRolou] = useState(false);
  const [teclado, setTeclado] = useState(false);
  const stackRef = useRef<Screen[]>([{ kind: "papel" }]);
  const homeRef = useRef<Screen>({ kind: "papel" });
  const depthRef = useRef(1);
  const skipPopRef = useRef(0);
  const bloqueioRef = useRef<(() => void) | null>(null);
  const pendenteRef = useRef<(() => void) | null>(null);
  const desfazerRef = useRef<(() => void) | null>(null);
  const voltarTelaRef = useRef<() => void>(() => {});
  const horasDentro = useRef<(() => boolean) | null>(null);
  const complementoDentro = useRef<(() => boolean) | null>(null);
  const [pelasHoras, setPelasHoras] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [maisAberto, setMaisAberto] = useState(false);
  const [escolhaLado, setEscolhaLado] = useState<MachineId[] | null>(null);
  const [hubAlvo, setHubAlvo] = useState<MachineId | null>(null);
  const [painelConfig, setPainelConfig] = useState<null | "lados" | "produtos">(null);
  const [horasDia, setHorasDia] = useState<HorasDia | null>(null);
  const [catalogoRemoto, setCatalogoRemoto] = useState<CatalogoSync | null>(null);
  const horasRef = useRef<HorasDia | null>(null);
  const screen = stack[stack.length - 1] ?? { kind: "papel" as const };
  const key = screenKey(screen);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const puxandoTudo = useRef(false);
  const catalogoRemotoRef = useRef<CatalogoSync | null>(null);

  useEffect(() => {
    const local = lerHorasLocal();
    if (!local || horasRef.current) return;
    horasRef.current = local;
    setHorasDia(local);
  }, []);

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
        if (!vivo) return;
        await refreshRef.current();
      } catch {
        /* fica com o que já está no celular */
      } finally {
        puxandoTudo.current = false;
      }
    }
    const arranque = window.setTimeout(() => void puxarTudo(), 800);
    const id = window.setInterval(() => void puxarTudo(), 10 * 60 * 1000);
    return () => {
      vivo = false;
      window.clearTimeout(arranque);
      window.clearInterval(id);
    };
  }, [state?.date]);

  useEffect(() => {
    if (!state || (screen.kind !== "fechamento" && screen.kind !== "horas" && screen.kind !== "complemento" && screen.kind !== "sheet")) return;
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
    if (screen.kind !== "horas" && screen.kind !== "complemento" && screen.kind !== "matrices" && painelConfig !== "produtos") return;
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
  }, [screen.kind, painelConfig]);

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
    const vv = window.visualViewport;
    let cheio = vv?.height ?? window.innerHeight;
    let aberto = false;
    let timer = 0;
    const campo = (alvo: EventTarget | null) => {
      if (alvo instanceof HTMLTextAreaElement) return alvo;
      if (!(alvo instanceof HTMLInputElement)) return null;
      if (["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "hidden", "image"].includes(alvo.type)) return null;
      return alvo;
    };
    const soltar = (alvo: HTMLElement | null) => {
      alvo?.classList.remove("campo-no-teclado");
    };
    const velo = (mostrar: boolean) => {
      const atual = document.getElementById("velo-teclado");
      if (!mostrar) {
        atual?.remove();
        return;
      }
      let camada = atual;
      if (!camada) {
        camada = document.createElement("div");
        camada.id = "velo-teclado";
        for (const lado of ["cima", "baixo", "esq", "dir"]) {
          const parte = document.createElement("div");
          parte.dataset.lado = lado;
          camada.appendChild(parte);
        }
        camada.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          const ativo = document.activeElement;
          if (ativo instanceof HTMLElement) ativo.blur();
        });
        document.body.appendChild(camada);
      }
      const alvo = document.querySelector(".campo-no-teclado");
      if (!(alvo instanceof HTMLElement)) return;
      const box = alvo.getBoundingClientRect();
      const folga = 8;
      const esquerda = box.left - folga;
      const topo = box.top - folga;
      const direita = box.right + folga;
      const baixo = box.bottom + folga;
      const partes: Record<string, string> = {
        cima: `left:0;right:0;top:0;height:${Math.max(0, topo)}px;`,
        baixo: `left:0;right:0;top:${baixo}px;bottom:0;`,
        esq: `left:0;top:${topo}px;width:${Math.max(0, esquerda)}px;height:${Math.max(0, baixo - topo)}px;`,
        dir: `left:${direita}px;right:0;top:${topo}px;height:${Math.max(0, baixo - topo)}px;`,
      };
      camada.querySelectorAll("div").forEach((parte) => {
        const lado = (parte as HTMLElement).dataset.lado || "";
        (parte as HTMLElement).style.cssText = partes[lado] || "";
      });
    };
    const prender = () => {
      document.querySelectorAll(".campo-no-teclado").forEach((item) => item.classList.remove("campo-no-teclado"));
      const el = campo(document.activeElement);
      if (!el || el.disabled || el.readOnly) {
        velo(false);
        return;
      }
      const altura = vv?.height ?? window.innerHeight;
      if (altura > cheio) cheio = altura;
      if (cheio - altura < 120) {
        velo(false);
        return;
      }
      const coberto = Math.max(0, window.innerHeight - altura - (vv?.offsetTop ?? 0));
      const nav = document.querySelector("[data-nav]");
      let navExtra = 0;
      if (nav instanceof HTMLElement) {
        const box = nav.getBoundingClientRect();
        const topo = vv?.offsetTop ?? 0;
        if (box.height > 8 && box.bottom > topo + 8 && box.top < topo + altura) navExtra = box.height;
      }
      document.documentElement.style.setProperty("--teclado-sobra", `${Math.round(coberto + navExtra)}px`);
      el.classList.add("campo-no-teclado");
      velo(true);
    };
    const medir = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const altura = vv?.height ?? window.innerHeight;
        if (altura > cheio) cheio = altura;
        const agora = cheio - altura > 120;
        if (aberto && !agora) {
          const ativo = document.activeElement;
          if (ativo instanceof HTMLElement && ativo.closest("input, textarea")) ativo.blur();
        }
        aberto = agora;
        setTeclado(agora);
        if (agora) prender();
        else {
          velo(false);
          document.querySelectorAll(".campo-no-teclado").forEach((item) => item.classList.remove("campo-no-teclado"));
        }
      }, 60);
    };
    const aoFocar = () => prender();
    const aoSair = (event: FocusEvent) => {
      soltar(campo(event.target));
      window.setTimeout(() => {
        if (!campo(document.activeElement)) velo(false);
      }, 0);
    };
    medir();
    vv?.addEventListener("resize", medir);
    vv?.addEventListener("scroll", medir);
    window.addEventListener("resize", medir);
    document.addEventListener("focusin", aoFocar);
    document.addEventListener("focusout", aoSair);
    return () => {
      window.clearTimeout(timer);
      vv?.removeEventListener("resize", medir);
      vv?.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
      document.removeEventListener("focusin", aoFocar);
      document.removeEventListener("focusout", aoSair);
      document.querySelectorAll(".campo-no-teclado").forEach((item) => item.classList.remove("campo-no-teclado"));
      document.getElementById("velo-teclado")?.remove();
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const alvo = event.target;
      if (alvo instanceof HTMLElement && alvo.closest("input, textarea, select")) return;
      event.preventDefault();
      voltarTelaRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
    if (stackRef.current.at(-1)?.kind === "complemento" && complementoDentro.current?.()) return;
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
    const vista = { ...current, stations: gradeVisivel(current.stations, current.outros, current.date, current.turno, anteriores) };
    try {
      const { entregarArquivos, renderFichasDaMaquina } = await import("@/lib/ficha-image");
      const grupos = await renderFichasDaMaquina(vista, machine);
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

  function seguirMaquina(machine: MachineId) {
    const current = read();
    if (!current) return;
    if (sessao?.papel === "preparador") {
      setHubAlvo(machine);
      return;
    }
    push(destinoDaMaquina(state, machine));
  }

  function openMachine(machine: MachineId) {
    const current = read();
    if (!current) return;
    if ((MAQUINAS_PISO as readonly string[]).includes(machine)) {
      const base = machine as MaquinaPiso;
      const opcoes = ladosAtivos(current.modelos, base);
      if (opcoes.length > 1) {
        setEscolhaLado(opcoes);
        return;
      }
      machine = opcoes[0] ?? base;
    }
    seguirMaquina(machine);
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
        const chave = stationKey(machine, station);
        const salvo = guardarCorte(current.stations[chave], sessao?.papel === "preparador" ? (sessao.turno ?? "1") : current.turno, config, salvoEm);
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
      const visiveis = gradeVisivel(stateNow.stations, stateNow.outros, stateNow.date, stateNow.turno, anteriores);
      const slot = outro
        ? { numero: outro.numero, referencia: outro.referencia }
        : activeMatrix(visiveis[stationKey(machine, station)], side);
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
      const visiveis = gradeVisivel(stateNow.stations, stateNow.outros, stateNow.date, stateNow.turno, anteriores);
      const slot = outro
        ? { numero: outro.numero, referencia: outro.referencia }
        : activeMatrix(
            cor?.grades[String(station)] ?? visiveis[stationKey(machine, station)],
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

  const telaFixa = screen.kind === "papel";
  const telaProducao = screen.kind === "producao";
  const telaEstacoes = screen.kind === "stations";
  const telaMatrizes = screen.kind === "matrices";
  const telaCentral = telaProducao || telaEstacoes || telaMatrizes;
  const telaProblemas = screen.kind === "problems";
  const telaBloco = screen.kind === "machines" || screen.kind === "fechamento" || screen.kind === "horas" || screen.kind === "complemento" || screen.kind === "config" || screen.kind === "sheet" || telaCentral || telaProblemas;

  return (
    <div className="relative flex h-dvh flex-col bg-bg text-fg">
      <header className="shrink-0 border-b border-line bg-surface">
        <div className="h-1 bg-accent" />
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2 lg:max-w-none lg:px-5">
          <button type="button" onClick={irParaCasa} className="min-w-0 flex-1 text-left">
            <h1 className="font-display text-2xl leading-none tracking-wide text-accent">
              Injeção EVA
            </h1>
            <p className="mt-0.5 flex items-center gap-1 font-display text-lg leading-none text-fg">
              <span>(Sobral)</span>
              {cloud === true ? <NuvemServidor ligada /> : cloud === false ? <NuvemServidor ligada={false} /> : null}
            </p>
          </button>
          <div data-nav="" className="hidden shrink-0 items-center gap-2 lg:flex">
            <button
              type="button"
              onClick={irParaCasa}
              className="inline-flex items-center gap-2 rounded-tile border border-line bg-surface px-3 py-2 text-sm font-semibold hover:bg-miolo"
            >
              <House className="size-4" />
              Início
            </button>
            <div
              className="relative"
              onMouseEnter={() => setMaisAberto(true)}
              onMouseLeave={() => setMaisAberto(false)}
            >
              <button
                type="button"
                className={cx(
                  "inline-flex items-center rounded-tile px-3 py-2 text-sm font-semibold",
                  screen.kind === "fechamento" || screen.kind === "horas" || screen.kind === "complemento" || screen.kind === "config"
                    ? "bg-accent text-accent-ink"
                    : "border border-line bg-surface hover:bg-miolo",
                )}
              >
                Mais
              </button>
              {maisAberto ? (
                <div className="absolute right-0 top-full z-50 w-56 pt-2">
                  <div className="rounded-2xl border border-line bg-surface p-1.5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]">
                    {(
                      [
                        { kind: "fechamento" as const, nome: "Fechamento" },
                        { kind: "horas" as const, nome: "Horas" },
                        { kind: "complemento" as const, nome: "Complemento" },
                        { kind: "config" as const, nome: "Configurações" },
                      ]
                    ).map((item) => {
                      const ativo = screen.kind === item.kind;
                      return (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => {
                            setMaisAberto(false);
                            push({ kind: item.kind });
                          }}
                          className={cx(
                            "block w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold",
                            ativo ? "bg-accent text-accent-ink" : "text-fg hover:bg-miolo",
                          )}
                        >
                          {item.nome}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <div className="relative z-50 lg:hidden">
            <button
              type="button"
              onClick={abrirMenu}
              aria-expanded={menuAberto}
              aria-label="Menu"
              className={cx(
                "inline-flex size-[2.925rem] shrink-0 items-center justify-center rounded-tile border",
                menuAberto ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface",
              )}
            >
              <Menu className="size-[1.625rem]" />
            </button>
            {menuAberto ? (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-3xl border border-line bg-surface p-2 shadow-[0_16px_40px_rgba(29,42,58,0.18)]">
                {(
                  [
                    { kind: "fechamento" as const, nome: "Fechamento", icone: ClipboardList },
                    { kind: "horas" as const, nome: "Horas", icone: Clock },
                    { kind: "complemento" as const, nome: "Complemento", icone: Scale },
                    { kind: "config" as const, nome: "Configurações", icone: Settings },
                  ]
                ).map((item) => {
                  const Icone = item.icone;
                  const ativo = screen.kind === item.kind;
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
              "pb-28",
            screen.kind === "sheet" ? "max-w-6xl lg:max-w-none lg:px-5 lg:py-3" : "max-w-6xl lg:px-8",
            dir === "forward" ? "enter-forward" : "enter-back",
          )}
        >
          {screen.kind === "papel" ? (
            <PortaScreen onPick={chooseSessao} />
          ) : null}

          {screen.kind === "fechamento" ? (
            <Suspense fallback={<Girando />}>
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
            <Suspense fallback={<Girando />}>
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

          {screen.kind === "complemento" ? (
            <Suspense fallback={<Girando />}>
              <Complemento horas={horasDia} modelos={state.modelos} aoVoltar={complementoDentro} />
            </Suspense>
          ) : null}

          {screen.kind === "config" ? (
            <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
              <h2 className="shrink-0 text-center font-display text-4xl leading-none text-accent">Configurações</h2>
              <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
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
                        <div key={machine} className="rounded-2xl border border-rule bg-miolo px-3 py-3">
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
                <Suspense fallback={<Girando />}>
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

          {papel === "preparador" && screen.kind === "machines" ? (
            <MachinesScreen state={state} onOpen={openMachine} />
          ) : null}

          {papel === "preparador" && screen.kind === "modelo" ? (
            <ModeloScreen
              opcoes={ladosAtivos(state.modelos, screen.machine)}
              onPick={(escolhida) => setHubAlvo(escolhida)}
            />
          ) : null}

          {papel === "preparador" && screen.kind === "producao" ? (
            <Suspense fallback={<Girando />}>
            <ProducaoScreen
              state={state}
              machine={screen.machine}
              turno={sessao?.turno ?? state.turno}
              onSave={(valores) => salvarProducao(screen.machine, sessao?.turno ?? state.turno, valores)}
              pelasHoras={pelasHoras}
            />
            </Suspense>
          ) : null}

          {papel === "preparador" && screen.kind === "ask" ? (
            <Suspense fallback={<Girando />}>
            <AskScreen
              machine={screen.machine}
              onEdit={() => push({ kind: "matrices", machine: screen.machine })}
              onSkip={() => replaceTop({ kind: "stations", machine: screen.machine })}
              onTrocar={() => push({ kind: "machines" })}
            />
            </Suspense>
          ) : null}

          {papel === "preparador" && screen.kind === "matrices" ? (
            <Suspense fallback={<Girando />}>
            <MatrixGradeScreen
              state={state}
              machine={screen.machine}
              escolher={screen.escolher}
              onVoltar={back}
              onSave={(configs) => saveGrade(screen.machine, configs)}
            />
            </Suspense>
          ) : null}

          {papel === "preparador" && screen.kind === "stations" ? (
            <Suspense fallback={<Girando />}>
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
            </Suspense>
          ) : null}

          {papel === "preparador" && screen.kind === "side" ? (
            <Suspense fallback={<Girando />}>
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
            </Suspense>
          ) : null}

          {papel === "preparador" && screen.kind === "problems" ? (
            <Suspense fallback={<Girando />}>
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
            />
            </Suspense>
          ) : null}

          {papel && screen.kind === "sheet" ? (
            <Suspense fallback={<Girando />}>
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
          className="fixed bottom-24 right-4 z-40 grid size-11 place-items-center rounded-full border border-rule bg-white text-fg shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:bottom-6"
        >
          <ChevronDown className="size-5 rotate-180" />
        </button>
      ) : null}
      {screen.kind === "papel" || teclado ? null : (
        <div data-nav="" className="flex shrink-0 justify-end border-t border-line bg-surface px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
          <button
            type="button"
            onClick={back}
            aria-label="Voltar"
            className="inline-flex size-[2.925rem] items-center justify-center rounded-tile border border-line bg-surface"
          >
            <ChevronLeft className="size-[1.625rem]" />
          </button>
        </div>
      )}
      {escolhaLado ? (
        <div
          className="fixed inset-0 z-[80] grid place-items-center bg-black/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setEscolhaLado(null);
          }}
        >
          <div className="w-full max-w-sm rounded-[1.75rem] border border-line bg-surface p-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]">
            <p className="text-center font-display text-3xl leading-none text-accent">Selecione</p>
            <div className="mt-4 grid gap-2">
              {escolhaLado.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setEscolhaLado(null);
                    seguirMaquina(id);
                  }}
                  className="rounded-2xl border border-line bg-white py-4 text-center font-display text-3xl leading-none hover:bg-miolo"
                >
                  {id}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function NuvemServidor({ ligada }: { ligada: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx("size-4 shrink-0", ligada ? "text-ok" : "text-no")}
      aria-label={ligada ? "Servidor online" : "Servidor offline"}
      role="img"
    >
      <path fill="currentColor" d="M7 17.6h9.5a3.7 3.7 0 0 0 .3-7.4 4.8 4.8 0 0 0-9.1-1.1A3.3 3.3 0 0 0 7 17.6Z" />
      {ligada ? null : <path d="M3.4 20.4 20.6 3.6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

function Loading() {
  return (
    <main className="flex h-dvh flex-col bg-bg text-fg">
      <header className="border-b border-line bg-surface">
        <div className="h-1 bg-accent" />
        <div className="px-4 py-2">
          <h1 className="font-display text-2xl leading-none tracking-wide text-accent">
            Injeção EVA
          </h1>
          <p className="mt-0.5 font-display text-lg leading-none text-fg">(Sobral)</p>
        </div>
      </header>
      <Girando />
    </main>
  );
}

function PortaScreen({ onPick }: { onPick: (sessao: Sessao) => void }) {
  const turnos = [
    { turno: "1" as const, icone: Sun },
    { turno: "2" as const, icone: Sunset },
    { turno: "3" as const, icone: Moon },
  ];
  return (
    <div className="mx-auto w-full max-w-md rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:max-w-3xl lg:py-4">
      <div className="grid gap-3 lg:grid-cols-2">
        {turnos.map(({ turno, icone: Icone }) => (
          <button
            key={turno}
            type="button"
            onContextMenu={(event) => event.preventDefault()}
            onClick={() => onPick({ papel: "preparador", turno })}
            className="flex items-center gap-4 rounded-2xl bg-accent px-5 py-5 text-accent-ink lg:gap-3 lg:px-4 lg:py-3"
          >
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/20">
              <Icone className="size-6" strokeWidth={2.1} />
            </span>
            <span className="font-display text-4xl leading-none lg:text-2xl">{TURNO_LABEL[turno]}</span>
          </button>
        ))}
        <button
          type="button"
          onContextMenu={(event) => event.preventDefault()}
          onClick={() => onPick({ papel: "lider", turno: null })}
          className="flex items-center gap-4 rounded-2xl border border-line bg-miolo px-5 py-5 text-fg lg:gap-3 lg:px-4 lg:py-3"
        >
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
            <LayoutDashboard className="size-6" strokeWidth={2.1} />
          </span>
          <span className="font-display text-3xl leading-none lg:text-2xl">Dashboard geral</span>
        </button>
      </div>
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
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col lg:max-w-5xl">
      <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:py-4">
        <div className="mx-auto w-fit shrink-0">
          <p className="text-center font-display text-5xl leading-none tracking-wide text-accent lg:text-3xl">{TURNO_LABEL[state.turno]}</p>
          <div className="mt-3 h-px w-full bg-hair" />
        </div>
        <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(state.date)}</p>
        <div className="mt-5 min-h-0 flex-1 overflow-y-auto lg:mt-3">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          {MAQUINAS_PISO.map((machine) => {
            const count = perdasNoCartao(state, machine);
            return (
              <button
                key={machine}
                type="button"
                onClick={() => onOpen(machine)}
                className="flex min-h-28 flex-col rounded-2xl border border-rule bg-miolo px-3 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:min-h-0 lg:py-2"
              >
                <span className="font-display text-4xl leading-none lg:text-2xl">{machine}</span>
                <span className="mx-1 mt-2 h-px bg-hair" />
                <span className="mt-2 flex flex-1 flex-col items-center justify-center">
                  {count > 0 ? (
                    <>
                      <span className="font-display text-3xl leading-none tabular-nums text-accent lg:text-xl">{count}</span>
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

