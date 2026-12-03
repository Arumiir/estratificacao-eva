import { useState } from "react";
import { Moon, Send, Sun, Sunset } from "lucide-react";
import { perdasPorProblema } from "@/components/painel-calculo";
import { paresDasEntradas, percentualPerda, textoPercentual } from "@/components/comum";
import { formatHours, lerHorasTurno } from "@/components/AcompanhamentoHoras";
import {
  diaDoApontamento,
  diaOperacional,
  formatDateBR,
  maquinaBase,
  maquinasDoFiltro,
  mergeFechamentos,
  TURNO_LABEL,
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
      horas: atual.horas || (info.hb > 0 ? formatHours(info.hb) : ""),
      saldo: atual.saldo || (info.sd > 0 ? formatHours(info.sd) : ""),
      setup: atual.setup,
      obs: atual.obs || info.obs,
    };
  }
  return inicial;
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
}: {
  state: State;
  onCommit: (recipe: (current: State) => State) => void;
  onNotice: (text: string) => void;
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
  const campos = porTurno[turno];
  const [gerando, setGerando] = useState(false);

  function camposDe(machine: MachineId) {
    return campos[machine] ?? vazio();
  }

  function calcular(machine: MachineId) {
    const entradas = view.entries.filter(
      (entry) => entry.date === view.date && entry.turno === turno && entry.machine === machine,
    );
    const perdas = paresDasEntradas(entradas);
    const producao = (view.producao ?? [])
      .filter((item) => diaDoApontamento(item) === view.date && item.turno === turno && item.machine === machine)
      .reduce((soma, item) => soma + item.pares, 0);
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

  async function gerar() {
    if (escolhidas.length === 0 || gerando) return;
    const lista = maquinas.filter((machine) => escolhidas.includes(machine));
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
    <div className="mx-auto w-full max-w-md">
      <div className="grid grid-cols-3 gap-2">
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
            className={`inline-flex h-12 items-center justify-center gap-2 rounded-2xl font-display text-2xl leading-none ${item === turno ? "bg-accent text-accent-ink" : "border border-line bg-surface text-fg"}`}
          >
            <Icone className="size-4" strokeWidth={2.2} />
            {item}º
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm font-semibold text-muted">
        {TURNO_LABEL[turno]} · {formatDateBR(view.date)}
      </p>
      <div className="mt-4 grid gap-2">
        {maquinas.map((machine) => {
          const ligada = escolhidas.includes(machine);
          const conta = calcular(machine);
          const digitado = camposDe(machine);
          return (
            <div key={machine} className="rounded-tile border border-line bg-surface p-3">
              <button
                type="button"
                aria-pressed={ligada}
                onClick={() => alternar(machine)}
                className="flex w-full items-center gap-3 text-left"
              >
                <span
                  className={
                    ligada
                      ? "grid size-7 place-items-center rounded-lg bg-accent text-sm font-semibold text-accent-ink"
                      : "grid size-7 place-items-center rounded-lg bg-surface-2 text-sm font-semibold text-muted"
                  }
                >
                  {ligada ? "✓" : ""}
                </span>
                <span className="font-display text-3xl leading-none">{machine}</span>
                <span className="ml-auto text-right text-xs font-semibold text-muted">
                  {conta.producao} · {conta.perdas}
                  <br />
                  {conta.percentual || "---"}
                </span>
              </button>
              {ligada ? (
                <div className="mt-3 grid gap-2">
                  <input
                    value={digitado.horas}
                    placeholder="Horas baixadas"
                    autoComplete="off"
                    onChange={(event) => editar(machine, "horas", event.target.value)}
                    className="w-full rounded-tile border border-line bg-surface-2 px-3 py-3 text-base"
                  />
                  <input
                    value={digitado.saldo}
                    placeholder="Saldo"
                    autoComplete="off"
                    onChange={(event) => editar(machine, "saldo", event.target.value)}
                    className="w-full rounded-tile border border-line bg-surface-2 px-3 py-3 text-base"
                  />
                  <input
                    value={digitado.setup}
                    placeholder="Setup"
                    autoComplete="off"
                    onChange={(event) => editar(machine, "setup", event.target.value)}
                    className="w-full rounded-tile border border-line bg-surface-2 px-3 py-3 text-base"
                  />
                  <textarea
                    value={digitado.obs}
                    placeholder="Observações"
                    rows={3}
                    autoComplete="off"
                    onChange={(event) => editar(machine, "obs", event.target.value)}
                    className="w-full resize-y rounded-tile border border-line bg-surface-2 px-3 py-3 text-base"
                  />
                  {conta.problemas ? <p className="text-sm text-muted">Prob.: {conta.problemas}</p> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur">
        <button
          type="button"
          disabled={gerando || escolhidas.length === 0}
          onClick={() => void gerar()}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-base font-semibold text-accent-ink disabled:opacity-40"
        >
          {gerando ? "Enviando…" : <><Send className="size-4" /> Enviar texto</>}
        </button>
      </div>
    </div>
  );
}
