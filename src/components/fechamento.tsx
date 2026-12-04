import { useEffect, useRef, useState } from "react";
import { ChevronDown, Moon, Send, Sun, Sunset } from "lucide-react";
import { perdasPorProblema } from "@/components/painel-calculo";
import { percentualPerda, textoPercentual } from "@/components/comum";
import { pares } from "@/components/pares";
import { formatHours, lerHorasTurno } from "@/components/AcompanhamentoHoras";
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

  function alternar(machine: MachineId) {
    setEscolhidas((atual) => (atual.includes(machine) ? atual.filter((item) => item !== machine) : [...atual, machine]));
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
    <div className="mx-auto w-full max-w-3xl">
      <div className="rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_8px_24px_rgba(29,42,58,0.06)]">
        <div className="mx-auto w-fit">
          <h2 className="text-center font-display text-4xl leading-none text-accent">Fechamento de turno</h2>
          <div className="mt-3 h-px w-full bg-[#b7c6d6]" />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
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
              return (
                <section key={machine} className="overflow-hidden rounded-2xl border border-[#d5dee8] bg-[#f2f2f2]">
                  <button type="button" aria-expanded={ligada} onClick={() => alternar(machine)} className="relative flex w-full items-center px-3 py-3 text-left">
                    <span className="font-display text-3xl leading-none">{machine}</span>
                    <span className="mr-8 ml-auto text-right text-xs font-semibold text-muted">
                      {conta.producao} · {conta.perdas}
                      <br />
                      {conta.percentual || "---"}
                    </span>
                    <ChevronDown className={`absolute top-1/2 right-3 size-5 -translate-y-1/2 transition ${ligada ? "rotate-180" : ""}`} />
                  </button>
                  {ligada ? (
                    <div className="grid gap-2 px-3 pb-3">
                      <input
                        value={digitado.horas}
                        placeholder="Horas baixadas"
                        autoComplete="off"
                        onChange={(event) => editar(machine, "horas", event.target.value)}
                        className="w-full rounded-2xl border border-[#d5dee8] bg-surface px-3 py-3 text-base"
                      />
                      <input
                        value={digitado.saldo}
                        placeholder="Saldo"
                        autoComplete="off"
                        onChange={(event) => editar(machine, "saldo", event.target.value)}
                        className="w-full rounded-2xl border border-[#d5dee8] bg-surface px-3 py-3 text-base"
                      />
                      <input
                        value={digitado.setup}
                        placeholder="Setup"
                        autoComplete="off"
                        onChange={(event) => editar(machine, "setup", event.target.value)}
                        className="w-full rounded-2xl border border-[#d5dee8] bg-surface px-3 py-3 text-base"
                      />
                      <textarea
                        value={digitado.obs}
                        placeholder="Observações"
                        rows={3}
                        autoComplete="off"
                        onChange={(event) => editar(machine, "obs", event.target.value)}
                        className="w-full resize-y rounded-2xl border border-[#d5dee8] bg-surface px-3 py-3 text-base"
                      />
                      {conta.problemas ? <p className="text-sm text-muted">Prob.: {conta.problemas}</p> : null}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
        <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur">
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
    </div>
  );
}
