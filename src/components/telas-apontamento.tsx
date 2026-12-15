import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ListaSelect } from "@/components/lista-select";
import { AvisoSair, campoInicial, useFecharTeclado, useToque, type Campo } from "@/components/teclado";
import { cx, paresDasEntradas, percentualPerda, textoPercentual } from "@/components/comum";
import { ChevronDown, ChevronLeft, ImageDown, Layers } from "lucide-react";
import { definirProdutoDaMaquina, lerCatalogoLocal, produtosCrescentes, rotuloProduto, salvarCatalogoLocal, type ProdutoCatalogo } from "@/lib/catalogo-sync";
import { pushApontamentos } from "@/lib/apontamentos.functions";
import {
  NUMEROS_MATRIZ,
  PROBLEMS,
  REFERENCIAS_MATRIZ,
  SIDE_LABEL,
  SIDES,
  STATIONS,
  activeMatrix,
  coresDaMaquina,
  describeMatrix,
  diaDoApontamento,
  emptyConfig,
  formatDateBR,
  matrizUnicaNoDia,
  numeroLimpo,
  outroVivo,
  pad2,
  referenciaLimpa,
  shiftEntries,
  stationKey,
  type MachineId,
  type OutroMatriz,
  type Side,
  type State,
  type StationConfig,
  type Turno,
} from "@/lib/perdas";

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

export function ProducaoScreen({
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
  const [digitando, setDigitando] = useState(false);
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
  const toque = useToque();

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col lg:max-w-5xl">
      <div className={cx("flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface shadow-[0_4px_14px_rgba(29,42,58,0.10)]", digitando ? "px-3 py-3" : "px-4 py-5 lg:py-4")}>
        <div className="mx-auto w-fit shrink-0">
          <h2 className={cx("text-center font-display leading-none tracking-wide text-accent", digitando ? "text-3xl" : "text-5xl lg:text-3xl")}>{machine}</h2>
          <div className="mt-2 h-px w-full bg-hair" />
        </div>
        {digitando ? null : (
          <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none tabular-nums text-muted">{formatDateBR(state.date)}</p>
        )}
        {digitando ? null : (
        <div className="mt-5 shrink-0 grid grid-cols-3 overflow-hidden rounded-2xl border border-rule bg-miolo text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
          <div className="px-2 py-3">
            <p className="text-xs font-semibold text-muted">Produção</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums lg:text-2xl">{producao}</p>
          </div>
          <div className="border-x border-rule px-2 py-3">
            <p className="text-xs font-semibold text-muted">Perdas</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums lg:text-2xl">{perdas}</p>
          </div>
          <div className="px-2 py-3">
            <p className="text-xs font-semibold text-muted">% perdas</p>
            <p className="mt-1 font-display text-3xl leading-none tabular-nums lg:text-2xl">{textoPercentual(percentualPerda(perdas, producao))}</p>
          </div>
        </div>
        )}
        <div data-lista="" className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {numeros.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-rule bg-miolo px-4 py-8 text-center text-base text-muted">
            Sem matrizaria.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {numeros.map((item) => (
              <label
                key={item.id}
                data-bloco=""
                className="flex flex-col rounded-2xl border border-rule bg-miolo px-3 py-2 text-center"
              >
                <span className="font-display text-2xl leading-none">Nº {item.numero}</span>
                <input
                  inputMode="numeric"
                  value={valores[item.id] ?? ""}
                  aria-label={`Pares de ${item.numero}`}
                  placeholder="0"
                  readOnly={!livre}
                  onFocus={(event) => {
                    if (!livre || !toque) return;
                    setDigitando(true);
                    const caixa = event.currentTarget.closest("[data-bloco]");
                    const lista = event.currentTarget.closest("[data-lista]");
                    if (!(caixa instanceof HTMLElement) || !(lista instanceof HTMLElement)) return;
                    window.setTimeout(() => {
                      const acima = caixa.getBoundingClientRect().top - lista.getBoundingClientRect().top;
                      lista.scrollTo({ top: lista.scrollTop + acima - 8 });
                    }, 150);
                  }}
                  onBlur={() => {
                    window.setTimeout(() => {
                      const ativo = document.activeElement;
                      if (!(ativo instanceof HTMLElement) || !ativo.closest("[data-lista]")) setDigitando(false);
                    }, 80);
                  }}
                  onChange={(event) => {
                    if (!livre) return;
                    const limpo = event.target.value.replace(/\D/g, "").slice(0, 6);
                    setSujo(true);
                    setValores((atual) => ({ ...atual, [item.id]: limpo }));
                  }}
                  className={cx(
                    "mt-2 w-full rounded-xl border border-rule bg-white px-2 py-2 text-center font-display text-2xl leading-none tabular-nums placeholder:text-fg/25",
                    livre ? "" : "text-muted",
                  )}
                />
              </label>
            ))}
          </div>
        )}
        </div>
        <div className={cx("shrink-0", digitando ? "hidden" : "mt-4")}>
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
            className="w-full rounded-2xl bg-ok py-3 font-display text-2xl leading-none text-ok-ink disabled:opacity-50"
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



export function StationsScreen({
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
          <div className="mx-auto w-fit shrink-0">
            <h2 className="text-center font-display text-5xl leading-none tracking-wide text-accent lg:text-3xl">{machine}</h2>
            <div className="mt-3 h-px w-full bg-hair" />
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
              className="flex min-h-32 flex-col rounded-2xl border border-rule bg-miolo px-2 py-3 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:min-h-0 lg:py-2"
            >
              <span className="font-display text-4xl leading-none lg:text-2xl">{pad2(station)}</span>
              <span className="mx-2 mt-2 h-px bg-hair" />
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
                  <span className="flex flex-col items-center border-l border-hair px-1">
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
                        className="rounded-full bg-no px-3 py-1 font-semibold text-no-ink"
                      >
                        Excluir
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPedindo(outro.id)}
                      className="mt-2 self-start text-sm font-semibold text-no"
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
              className="rounded-2xl border border-rule bg-miolo px-4 py-4 text-center shadow-[0_4px_14px_rgba(29,42,58,0.10)]"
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
        className="flex h-[32rem] max-h-[78dvh] w-full min-w-0 max-w-lg flex-col overflow-hidden rounded-[1.75rem] bg-surface px-4 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-center font-display text-4xl leading-none text-accent">Troca de matriz</p>
        <div className="relative mt-5 min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            className="flex h-full w-full min-w-0 transition-transform duration-300 ease-out"
            style={{ transform: `translateX(-${passoIndice * 100}%)` }}
          >
            <div className="flex h-full w-full min-w-0 shrink-0 basis-full items-center overflow-hidden">
              <div className="w-full min-w-0 rounded-[1.25rem] border border-rule bg-miolo px-3 py-4">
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
                      className="min-w-0 rounded-2xl border border-rule bg-surface py-3 font-display text-2xl leading-none shadow-[0_4px_14px_rgba(29,42,58,0.10)] sm:py-4 sm:text-3xl"
                    >
                      {pad2(item)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex h-full w-full min-w-0 shrink-0 basis-full items-center overflow-hidden">
              <div className="w-full rounded-[1.25rem] border border-rule bg-miolo px-3 py-4">
                <p className="text-center font-display text-3xl leading-none text-accent">Lado</p>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAmbos(true);
                      setPasso("numero");
                    }}
                    className="rounded-2xl border border-rule bg-surface py-4 font-display text-3xl leading-none"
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
                    className="rounded-2xl border border-rule bg-surface py-4 font-display text-3xl leading-none"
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
                    className="rounded-2xl border border-rule bg-surface py-4 font-display text-3xl leading-none"
                  >
                    Direita
                  </button>
                </div>
              </div>
            </div>
            <div className="flex h-full w-full min-w-0 shrink-0 basis-full items-center overflow-hidden">
              <div className="w-full rounded-[1.25rem] border border-rule bg-miolo px-3 py-4">
                <div className="mx-auto w-fit">
                  <p className="text-center font-display text-3xl leading-none text-accent">Numeração</p>
                  <div className="mt-2 h-px w-full bg-hair" />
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
        <div className="mt-4 grid min-w-0 grid-cols-2 gap-2">
          <button type="button" onClick={onFechar} className="min-w-0 rounded-2xl bg-no py-3 text-sm font-semibold text-no-ink">
            Cancelar
          </button>
          <button
            type="button"
            disabled={passo !== "numero"}
            onClick={salvar}
            className="min-w-0 rounded-2xl bg-ok py-3 text-sm font-semibold text-ok-ink disabled:opacity-40"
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

export function SideScreen({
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

export function ProblemsScreen({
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
  const [abertos, setAbertos] = useState<string[]>([]);
  const [digitando, setDigitando] = useState(false);
  const substituir = useRef(new Set<string>());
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
    bloqueioRef.current = null;
    onEstacoes();
  }

  return (
    <div className={cx("m-auto flex h-full min-h-0 w-full max-w-5xl flex-col rounded-[1.75rem] border border-line bg-surface shadow-[0_4px_14px_rgba(29,42,58,0.10)]", digitando ? "px-3 py-3" : "px-4 py-5")}>
      <div className="mx-auto w-fit shrink-0">
        <p className={cx("text-center font-display leading-none tracking-wide text-accent", digitando ? "text-2xl" : "text-4xl")}>{titulo}</p>
        <div className="mt-2 h-px w-full bg-hair" />
      </div>
      <p className={cx("mt-2 shrink-0 text-center font-display leading-none text-fg", digitando ? "text-lg" : "text-2xl")}>{lugar}</p>
      {offDay ? <p className="mt-2 shrink-0 text-center text-sm font-semibold text-accent">Dia fechado.</p> : null}
      <div data-lista="" className="mt-3 min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-4">
          {problemasAgrupados().map((grupo) => {
            const aberto = abertos.includes(grupo.titulo);
            return (
              <section key={grupo.titulo} className="overflow-hidden rounded-2xl border border-rule bg-miolo">
                <button
                  type="button"
                  aria-expanded={aberto}
                  onClick={() =>
                    setAbertos((atual) => (atual.includes(grupo.titulo) ? [] : [grupo.titulo]))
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
                          data-perda=""
                          className="flex min-h-24 flex-col items-center justify-between gap-2 rounded-2xl border border-rule bg-surface px-2 py-2 text-center"
                        >
                          <p className="w-full text-xs font-semibold leading-snug break-normal sm:text-sm">{nomeQuebravel(problem.name)}</p>
                          <input
                            inputMode="numeric"
                            value={campo.texto === "0" ? "" : campo.texto}
                            placeholder="0"
                            aria-label={problem.name}
                            disabled={offDay}
                            onFocus={(event) => {
                              setDigitando(true);
                              substituir.current.add(problem.id);
                              event.currentTarget.select();
                              const caixa = event.currentTarget.closest("[data-perda]");
                              const lista = event.currentTarget.closest("[data-lista]");
                              if (!(caixa instanceof HTMLElement) || !(lista instanceof HTMLElement)) return;
                              window.setTimeout(() => {
                                const acima = caixa.getBoundingClientRect().top - lista.getBoundingClientRect().top;
                                lista.scrollTo({ top: lista.scrollTop + acima - 8, behavior: "smooth" });
                              }, 120);
                            }}
                            onBlur={() => {
                              substituir.current.delete(problem.id);
                              window.setTimeout(() => {
                                const ativo = document.activeElement;
                                if (!(ativo instanceof HTMLElement) || !ativo.closest("[data-lista]")) setDigitando(false);
                              }, 80);
                            }}
                            onChange={(event) => {
                              const bruto = event.target.value.replace(/\D/g, "").slice(0, 4);
                              const troca = substituir.current.delete(problem.id);
                              const antes = campo.texto;
                              let digitos = bruto;
                              if (troca && antes !== "0") {
                                if (bruto.startsWith(antes)) digitos = bruto.slice(antes.length);
                                else if (bruto.endsWith(antes)) digitos = bruto.slice(0, bruto.length - antes.length);
                              }
                              const n = Number(digitos) || 0;
                              setCampos((atual) => ({ ...atual, [problem.id]: { texto: String(n), modo: "total", ancora: n, digitos: String(n) } }));
                            }}
                            className="h-10 w-16 shrink-0 rounded-xl border border-rule bg-miolo text-center font-display text-2xl leading-none tabular-nums placeholder:text-fg/25"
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
      {digitando ? null : (
        <button
          type="button"
          disabled={offDay}
          onClick={salvar}
          className="mt-4 w-full shrink-0 rounded-2xl bg-ok py-4 font-display text-3xl leading-none text-ok-ink disabled:opacity-50"
        >
          Salvar
        </button>
      )}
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
    </div>
  );
}

function camposDasContagens(counts: Map<string, number>): Record<string, Campo> {
  const campos: Record<string, Campo> = {};
  for (const problem of PROBLEMS) campos[problem.id] = campoInicial(counts.get(problem.id) ?? 0);
  return campos;
}

export function AskScreen({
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

export function MatrixGradeScreen({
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
        <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
          <p className="shrink-0 text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</p>
          <div className="mx-auto mt-5 min-h-0 w-full max-w-md flex-1 overflow-y-auto rounded-[1.25rem] border border-rule bg-miolo px-3 py-4">
            <p className="text-center font-display text-3xl leading-none text-accent">Selecione o produto:</p>
            {catalogo.produtos.length === 0 ? (
              <p className="mt-4 text-center text-base text-muted">Nenhum produto. Cadastre em Configurações.</p>
            ) : (
              <div className="mt-4 grid gap-2">
                {produtosCrescentes(catalogo.produtos).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => escolherProduto(item.id)}
                    className="rounded-2xl border border-rule bg-surface px-4 py-4 text-center font-display text-3xl leading-none shadow-[0_4px_14px_rgba(29,42,58,0.10)]"
                  >
                    {rotuloProduto(item)}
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
    <div className="m-auto flex h-full min-h-0 w-full max-w-5xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
      <div className="mx-auto w-fit shrink-0">
        <p className="text-center font-display text-5xl leading-none tracking-wide text-accent">{machine}</p>
        <div className="mt-3 h-px w-full bg-hair" />
      </div>
      <p className="mt-3 shrink-0 text-center font-display text-2xl leading-none text-fg">{rotuloProduto(produto)}</p>
      <div className="mt-5 min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-2 md:grid-cols-2">
        {STATIONS.map((station, index) => {
          const draft = drafts[index] ?? emptyConfig();
          const lado = (titulo: string, numero: string, referencia: string, onNumero: (valor: string) => void, onReferencia: (valor: string) => void) => (
            <div>
              <div className="mx-auto mb-2 w-fit">
                <p className="text-center text-base font-semibold text-muted">{titulo}</p>
                <div className="mt-1 h-px w-full bg-hair" />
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
            <section key={station} className="rounded-2xl border border-rule bg-miolo px-3 py-3 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
              <div className="mx-auto w-fit">
                <p className="text-center font-display text-3xl leading-none">Estação {pad2(station)}</p>
                <div className="mt-2 h-px w-full bg-hair" />
              </div>
              <div className="mt-3 flex items-center justify-center gap-3">
                <span className="text-sm font-semibold text-muted">Sem lados</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.ambos}
                  aria-label={`Matriz única na estação ${station}`}
                  onClick={() => patch(index, { ...draft, ambos: !draft.ambos })}
                  className={cx("relative h-7 w-12 shrink-0 rounded-full", draft.ambos ? "bg-accent" : "bg-rule")}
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
                  <div className="border-l border-hair pl-2">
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
