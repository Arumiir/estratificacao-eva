import { useEffect, useRef, useState } from "react";
import { Moon, Send, Sun, Sunset } from "lucide-react";
import { perdasPorProblema } from "@/components/painel-calculo";
import { percentualPerda, textoPercentual } from "@/components/comum";
import { pares } from "@/components/pares";
import { formatHours, lerHorasTurno } from "@/components/AcompanhamentoHoras";
import { useFecharTeclado } from "@/components/teclado";
import {
  diaDoApontamento,
  diaOperacional,
  maquinaBase,
  maquinasDoFiltro,
  mergeFechamentos,
  numeroLimpo,
  referenciaLimpa,
  turnoPeloRelogio,
  type Fechamento,
  type MachineId,
  type State,
  type Turno,
} from "@/lib/perdas";

type Campos = { horas: string; saldo: string; setup: string; obs: string };

function vazio(): Campos {
  return { horas: "", saldo: "", setup: "", obs: "" };
}

function lerCampos(state: State, turno: Turno): Record<string, Campos> {
  const data = diaOperacional(turno);
  const horas = lerHorasTurno(data, turno);
  const lista = maquinasDoFiltro(state.modelos);
  const dono = (base: string) => {
    if ((lista as string[]).includes(base)) return base;
    return lista.find((item) => maquinaBase(item) === base) ?? null;
  };
  const inicial: Record<string, Campos> = {};
  for (const item of state.fechamentos ?? []) {
    if (item.date !== data || item.turno !== turno) continue;
    inicial[item.machine] = { horas: item.horasBaixadas, saldo: item.saldo, setup: item.setup, obs: item.obs };
  }
  for (const [base, info] of Object.entries(horas)) {
    const machine = dono(base);
    if (!machine) continue;
    const atual = inicial[machine] ?? vazio();
    inicial[machine] = {
      horas: info.hb > 0 ? formatHours(info.hb) : atual.horas,
      saldo: info.sd > 0 ? formatHours(info.sd) : atual.saldo,
      setup: atual.setup,
      obs: info.obs || atual.obs,
    };
  }
  return inicial;
}

function paresDaMaquina(entradas: { matrizNumero: string; matrizRel: string; station: number; side: string; outroId: string; problem: string }[]) {
  const grupos = new Map<string, Map<string, number>>();
  for (const entry of entradas) {
    const numero = numeroLimpo(entry.matrizNumero);
    const chave = numero ? `${numero}||${referenciaLimpa(entry.matrizRel)}` : `${entry.station}|${entry.side}|${entry.outroId}`;
    const problemas = grupos.get(chave) ?? new Map<string, number>();
    problemas.set(entry.problem, (problemas.get(entry.problem) ?? 0) + 1);
    grupos.set(chave, problemas);
  }
  let total = 0;
  for (const problemas of grupos.values()) {
    for (const solas of problemas.values()) total += pares(solas);
  }
  return total;
}

function ponto(texto: string) {
  if (!texto || texto === "----") return texto;
  return /[.!?]$/.test(texto) ? texto : `${texto}.`;
}

function nomeCurto(nome: string) {
  return nome.split(" - ")[0]?.trim() || nome;
}

function juntar(nomes: string[]) {
  const lista = nomes.filter(Boolean);
  if (lista.length === 0) return "";
  const [primeiro, ...resto] = lista;
  const cauda = resto.map((nome) => nome.charAt(0).toLocaleLowerCase("pt-BR") + nome.slice(1));
  if (cauda.length === 0) return primeiro;
  if (cauda.length === 1) return `${primeiro} e ${cauda[0]}`;
  return `${primeiro}, ${cauda.slice(0, -1).join(", ")} e ${cauda[cauda.length - 1]}`;
}

export function FechamentoTurno({
  state,
  onCommit,
  onNotice,
  horasVersao,
  pelasHoras,
}: {
  state: State;
  onCommit: (recipe: (current: State) => State) => void;
  onNotice: (text: string) => void;
  horasVersao: string;
  pelasHoras: boolean;
}) {
  const [turno, setTurno] = useState<Turno>(() => turnoPeloRelogio());
  const data = diaOperacional(turno);
  const view: State = { ...state, date: data, turno };
  const maquinas = maquinasDoFiltro(view.modelos);
  const [escolhidas, setEscolhidas] = useState<MachineId[]>([]);
  const [porTurno, setPorTurno] = useState<Record<Turno, Record<string, Campos>>>(() => ({
    "1": lerCampos(state, "1"),
    "2": lerCampos(state, "2"),
    "3": lerCampos(state, "3"),
  }));
  const editado = useRef<Record<string, Partial<Record<keyof Campos, boolean>>>>({});
  const campos = porTurno[turno];
  const [gerando, setGerando] = useState(false);
  const [popup, setPopup] = useState<MachineId | null>(null);
  const [editandoPopup, setEditandoPopup] = useState(false);
  const [rascunho, setRascunho] = useState<Campos>(vazio);
  useFecharTeclado(popup !== null, () => setPopup(null));

  useEffect(() => {
    setPorTurno((atual) => {
      const proximo = { ...atual };
      for (const item of ["1", "2", "3"] as const) {
        const vivo = lerCampos(state, item);
        const junto = { ...atual[item] };
        for (const [machine, camposVivos] of Object.entries(vivo)) {
          const marcado = editado.current[`${item}|${machine}`] ?? {};
          const anterior = junto[machine] ?? vazio();
          junto[machine] = {
            horas: marcado.horas ? anterior.horas : camposVivos.horas,
            saldo: marcado.saldo ? anterior.saldo : camposVivos.saldo,
            setup: anterior.setup || camposVivos.setup,
            obs: marcado.obs ? anterior.obs : camposVivos.obs,
          };
        }
        proximo[item] = junto;
      }
      return proximo;
    });
  }, [horasVersao, state.fechamentos, state.modelos]);

  function camposDe(machine: MachineId) {
    return campos[machine] ?? vazio();
  }

  function calcular(machine: MachineId) {
    const entradas = view.entries.filter(
      (entry) => entry.date === view.date && entry.turno === turno && entry.machine === machine,
    );
    const perdas = paresDaMaquina(entradas);
    const producaoManual = (view.producao ?? [])
      .filter((item) => diaDoApontamento(item) === view.date && item.turno === turno && item.machine === machine)
      .reduce((soma, item) => soma + item.pares, 0);
    const producaoHoras = lerHorasTurno(view.date, turno)[machine]?.producao ?? 0;
    const producao = pelasHoras ? producaoHoras : producaoManual;
    const percentual = percentualPerda(perdas, producao);
    const problemas = perdasPorProblema(entradas).slice(0, 3).map((item) => nomeCurto(item.name));
    return {
      perdas,
      producao,
      percentual: percentual === null ? "" : `${textoPercentual(percentual)}%`,
      problemas: juntar(problemas),
    };
  }

  function abrir(machine: MachineId) {
    setRascunho(camposDe(machine));
    setEditandoPopup(false);
    setPopup(machine);
  }

  function alternar(machine: MachineId) {
    setEscolhidas((atual) => (atual.includes(machine) ? atual.filter((item) => item !== machine) : [...atual, machine]));
  }

  function salvarEdicao() {
    if (!popup) return;
    const machine = popup;
    (["horas", "saldo", "setup", "obs"] as const).forEach((chave) => editar(machine, chave, rascunho[chave]));
    setEditandoPopup(false);
  }

  function editar(machine: MachineId, chave: keyof Campos, valor: string) {
    editado.current[`${turno}|${machine}`] = { ...(editado.current[`${turno}|${machine}`] ?? {}), [chave]: true };
    setPorTurno((atual) => ({
      ...atual,
      [turno]: { ...atual[turno], [machine]: { ...(atual[turno][machine] ?? vazio()), [chave]: valor } },
    }));
  }

  function textoDa(machine: MachineId) {
    const conta = calcular(machine);
    const digitado = camposDe(machine);
    const linhas = [`${machine}:`];
    const por = (rotulo: string, valor: string) => {
      const limpo = valor.trim();
      if (!limpo || limpo === "----") return;
      linhas.push(`• ${rotulo}: ${limpo}`);
    };
    por("Horas Baixadas", digitado.horas);
    linhas.push(`• Produção: ${conta.producao}`);
    linhas.push(`• Perdas: ${conta.perdas}`);
    por("Percentual", conta.percentual);
    por("Saldo", digitado.saldo);
    por("Setup", digitado.setup.trim() ? ponto(digitado.setup.trim()) : "");
    por("Prob.", conta.problemas ? ponto(conta.problemas) : "");
    const obs = digitado.obs.trim();
    if (obs.includes("\n")) linhas.push(`• OBS:\n${obs}`);
    else por("OBS", obs);
    return linhas;
  }

  function enviarTexto(texto: string) {
    const url = `https://wa.me/?text=${encodeURIComponent(texto)}`;
    window.location.assign(url);
  }

  const comDados = maquinas.filter((machine) => {
    const conta = calcular(machine);
    return conta.producao > 0 || conta.perdas > 0;
  });

  async function gerar() {
    if (escolhidas.length === 0 || gerando) return;
    const lista = comDados.filter((machine) => escolhidas.includes(machine));
    setGerando(true);
    try {
      const salvos: Fechamento[] = [];
      const agora = Date.now();
      for (const machine of lista) {
        const digitado = camposDe(machine);
        salvos.push({
          id: `${view.date}|${turno}|${machine}`,
          date: view.date,
          turno,
          machine,
          horasBaixadas: digitado.horas.trim(),
          producao: calcular(machine).producao,
          saldo: digitado.saldo.trim(),
          setup: digitado.setup.trim(),
          obs: digitado.obs.trim(),
          salvoEm: agora,
        });
      }
      onCommit((current) => ({
        ...current,
        fechamentos: mergeFechamentos(current.fechamentos ?? [], salvos),
      }));
      await enviarTexto(lista.map((machine) => textoDa(machine).join("\n")).join("\n\n"));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      onNotice("Não foi possível enviar o texto.");
    } finally {
      setGerando(false);
    }
  }

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col">
      <div className="flex h-full min-h-0 flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
        <h2 className="shrink-0 text-center font-display text-4xl leading-none text-accent">Fechamento de turno</h2>
        <div className="mt-4 grid shrink-0 grid-cols-3 gap-2">
          {(
            [
              ["1", Sun],
              ["2", Sunset],
              ["3", Moon],
            ] as const
          ).map(([item, Icone]) => (
            <button
              key={item}
              type="button"
              onClick={() => setTurno(item)}
              className={`inline-flex h-12 items-center justify-center gap-2 rounded-2xl font-display text-2xl leading-none ${item === turno ? "bg-accent text-accent-ink" : "border border-[#d5dee8] bg-[#f2f2f2] text-fg"}`}
            >
              <Icone className="size-4" strokeWidth={2.2} />
              {item}º
            </button>
          ))}
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {comDados.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-[#d5dee8] bg-[#f2f2f2] px-4 py-8 text-center text-base text-muted">
            Nenhuma máquina com produção ou perda neste turno.
          </p>
        ) : (
          <div className="mt-4 grid gap-2">
            {comDados.map((machine) => {
              const ligada = escolhidas.includes(machine);
              const conta = calcular(machine);
              const digitado = camposDe(machine);
              const fato = (rotulo: string, valor: string) => (
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold text-muted">{rotulo}</span>
                  <span className="mt-0.5 block truncate text-sm font-semibold leading-tight">{valor || "—"}</span>
                </span>
              );
              return (
                <div
                  key={machine}
                  role="button"
                  tabIndex={0}
                  onClick={() => abrir(machine)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    abrir(machine);
                  }}
                  className={`relative h-36 rounded-2xl border px-3 py-3 text-left ${ligada ? "border-accent bg-accent-soft" : "border-[#d5dee8] bg-[#f2f2f2]"}`}
                >
                  <span className="flex items-center justify-between gap-2 pr-10">
                    <span className="font-display text-3xl leading-none">{machine}</span>
                  </span>
                  <span className="mt-3 grid grid-cols-3 gap-2">
                    {fato("Produção", String(conta.producao))}
                    {fato("Perdas", String(conta.perdas))}
                    {fato("%", conta.percentual)}
                    {fato("Horas", digitado.horas.trim())}
                    {fato("Saldo", digitado.saldo.trim())}
                  </span>
                  <button
                    type="button"
                    aria-pressed={ligada}
                    aria-label={ligada ? `Tirar ${machine}` : `Selecionar ${machine}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      alternar(machine);
                    }}
                    className={`absolute top-3 right-3 grid size-7 place-items-center rounded-lg text-sm font-semibold ${ligada ? "bg-accent text-accent-ink" : "border border-[#d5dee8] bg-surface text-transparent"}`}
                  >
                    ✓
                  </button>
                </div>
              );
            })}
          </div>
        )}
        </div>
        <div className="mt-4 shrink-0 border-t border-line pt-3">
          <button
            type="button"
            disabled={gerando || !comDados.some((machine) => escolhidas.includes(machine))}
            onClick={() => void gerar()}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-ok font-display text-3xl leading-none text-ok-ink disabled:opacity-40"
          >
            {gerando ? "Enviando…" : <><Send className="size-5" /> Enviar</>}
          </button>
        </div>
      </div>
      {popup ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setPopup(null)}>
          <div
            data-teclado=""
            className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-[1.75rem] bg-surface px-5 py-5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="shrink-0 text-center font-display text-4xl leading-none text-accent">{popup}</p>
            <div className="mt-4 grid shrink-0 grid-cols-3 gap-2 text-center">
              <span>
                <span className="block text-xs font-semibold text-muted">Produção</span>
                <span className="mt-0.5 block text-sm font-semibold">{calcular(popup).producao}</span>
              </span>
              <span>
                <span className="block text-xs font-semibold text-muted">Perdas</span>
                <span className="mt-0.5 block text-sm font-semibold">{calcular(popup).perdas}</span>
              </span>
              <span>
                <span className="block text-xs font-semibold text-muted">%</span>
                <span className="mt-0.5 block text-sm font-semibold">{calcular(popup).percentual || "—"}</span>
              </span>
            </div>
            <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
              {editandoPopup ? (
                <div className="grid gap-2">
                  <input
                    value={rascunho.horas}
                    placeholder="Horas baixadas"
                    autoComplete="off"
                    onChange={(event) => setRascunho((atual) => ({ ...atual, horas: event.target.value }))}
                    className="w-full rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-base"
                  />
                  <input
                    value={rascunho.saldo}
                    placeholder="Saldo"
                    autoComplete="off"
                    onChange={(event) => setRascunho((atual) => ({ ...atual, saldo: event.target.value }))}
                    className="w-full rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-base"
                  />
                  <input
                    value={rascunho.setup}
                    placeholder="Setup"
                    autoComplete="off"
                    onChange={(event) => setRascunho((atual) => ({ ...atual, setup: event.target.value }))}
                    className="w-full rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-base"
                  />
                  <textarea
                    value={rascunho.obs}
                    placeholder="Observações"
                    rows={3}
                    autoComplete="off"
                    onChange={(event) => setRascunho((atual) => ({ ...atual, obs: event.target.value }))}
                    className="w-full resize-y rounded-2xl border border-[#d5dee8] bg-[#f2f2f2] px-3 py-3 text-base"
                  />
                </div>
              ) : (
                <div className="grid gap-3 text-sm">
                  <p><span className="text-muted">Horas</span> {camposDe(popup).horas.trim() || "—"}</p>
                  <p><span className="text-muted">Saldo</span> {camposDe(popup).saldo.trim() || "—"}</p>
                  <p><span className="text-muted">Setup</span> {camposDe(popup).setup.trim() || "—"}</p>
                  <p className="whitespace-pre-wrap"><span className="text-muted">Observações</span> {camposDe(popup).obs.trim() || "—"}</p>
                  <p><span className="text-muted">Prob.</span> {calcular(popup).problemas || "—"}</p>
                </div>
              )}
            </div>
            <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
              {editandoPopup ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setRascunho(camposDe(popup));
                      setEditandoPopup(false);
                    }}
                    className="rounded-2xl bg-no py-3 text-sm font-semibold text-no-ink"
                  >
                    Cancelar
                  </button>
                  <button type="button" onClick={salvarEdicao} className="rounded-2xl bg-ok py-3 text-sm font-semibold text-ok-ink">
                    Salvar
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setRascunho(camposDe(popup));
                    setEditandoPopup(true);
                  }}
                  className="col-span-2 rounded-2xl bg-accent py-3 text-sm font-semibold text-accent-ink"
                >
                  Editar
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
