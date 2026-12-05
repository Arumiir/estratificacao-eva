import { useEffect, useRef, useState } from "react";

export function useToque() {
  const [toque, setToque] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  });
  useEffect(() => {
    const mq = window.matchMedia("(hover: none) and (pointer: coarse)");
    const atualizar = () => setToque(mq.matches);
    atualizar();
    mq.addEventListener("change", atualizar);
    return () => mq.removeEventListener("change", atualizar);
  }, []);
  return toque;
}

import { definirFechador, tecladoAberto } from "@/components/teclado-estado";

export { tecladoAberto };

function scrollPai(elemento: HTMLElement) {
  let pai = elemento.parentElement;
  while (pai) {
    const estilo = getComputedStyle(pai);
    if (/(auto|scroll)/.test(estilo.overflowY) && pai.scrollHeight > pai.clientHeight + 4) return pai;
    pai = pai.parentElement;
  }
  return null;
}

function subirCampoAtivo() {
  const elemento = document.querySelector("[data-foco]");
  if (!(elemento instanceof HTMLElement)) return;
  const bloco = elemento.closest("[data-bloco]");
  const alvo = bloco instanceof HTMLElement ? bloco : elemento;
  const scroller = scrollPai(alvo);
  if (!scroller) return;
  const teclado = document.querySelector("[data-teclado]");
  const nav = document.querySelector("nav[data-nav]");
  const tecladoTopo = teclado instanceof HTMLElement ? teclado.getBoundingClientRect().top : window.innerHeight;
  const navTopo = nav instanceof HTMLElement ? nav.getBoundingClientRect().top : window.innerHeight;
  const pai = scroller.getBoundingClientRect();
  const fundo = Math.min(tecladoTopo, navTopo, pai.bottom) - 12;
  const topo = Math.max(pai.top + 8, 8);
  const box = alvo.getBoundingClientRect();
  let delta = 0;
  if (box.bottom > fundo) delta = box.bottom - fundo;
  else if (box.top < topo) delta = box.top - topo;
  if (Math.abs(delta) > 2) scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: "smooth" });
}

/** Toque fora guarda o número e fecha o teclado. O voltar do celular usa tecladoAberto. */
export function useFecharTeclado(aberto: boolean, fechar: () => void, ancora?: string | null) {
  const fecharRef = useRef(fechar);
  fecharRef.current = fechar;
  useEffect(() => {
    if (!aberto) return;
    const atual = () => fecharRef.current();
    definirFechador(atual);
    let fecharNoSoltar = false;
    const fora = (event: Event) => {
      const alvo = event.target;
      return !(alvo instanceof Element && alvo.closest("[data-teclado], [data-campo-teclado], [data-nav]"));
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!fora(event)) {
        fecharNoSoltar = false;
        document.documentElement.classList.remove("sem-aperto");
        return;
      }
      fecharNoSoltar = true;
      document.documentElement.classList.add("sem-aperto");
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!fecharNoSoltar) return;
      fecharNoSoltar = false;
      event.preventDefault();
      event.stopPropagation();
      const engolir = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
      };
      document.addEventListener("click", engolir, true);
      window.setTimeout(() => document.removeEventListener("click", engolir, true), 500);
      window.setTimeout(atual, 0);
      window.setTimeout(() => document.documentElement.classList.remove("sem-aperto"), 220);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    const timer = window.setTimeout(subirCampoAtivo, 60);
    return () => {
      window.clearTimeout(timer);
      if (tecladoAberto() === atual) definirFechador(null);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
      window.setTimeout(() => document.documentElement.classList.remove("sem-aperto"), 220);
    };
  }, [aberto, ancora]);
}

export type Campo = {
  texto: string;
  modo: "total" | "soma" | "tira";
  ancora: number;
  digitos: string;
};

export function campoInicial(total: number): Campo {
  const n = Math.max(0, Math.floor(total));
  return { texto: String(n), modo: "total", ancora: n, digitos: "" };
}

export function CampoNumero({
  valor,
  onChange,
  placeholder,
  decimal = false,
  texto = false,
}: {
  valor: string;
  onChange: (valor: string) => void;
  placeholder: string;
  decimal?: boolean;
  texto?: boolean;
}) {
  const classe = `flex h-11 w-full items-center rounded-xl border border-line bg-surface-2 px-3 text-left${texto ? "" : " tabular-nums"}`;
  return (
    <input
      inputMode={texto ? "text" : "decimal"}
      value={valor}
      placeholder={placeholder}
      onChange={(event) =>
        onChange(
          (texto ? event.target.value.replace(/[^\p{L}\d ]/gu, "") : event.target.value.replace(decimal ? /[^\d,.]/g : /\D/g, "")).slice(0, texto ? 32 : 12),
        )
      }
      className={classe}
    />
  );
}

export function AvisoSair({ onFicar, onSair }: { onFicar: () => void; onSair: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/40 p-3 sm:place-items-center"
      onClick={(event) => {
        if (event.target === event.currentTarget) onFicar();
      }}
    >
      <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
        <p className="text-center text-lg font-semibold">O que foi digitado não será salvo.</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={onFicar} className="rounded-2xl bg-surface-2 py-3 text-sm font-semibold">
            Ficar
          </button>
          <button type="button" onClick={onSair} className="rounded-2xl bg-accent py-3 text-sm font-semibold text-white">
            Sair
          </button>
        </div>
      </div>
    </div>
  );
}
