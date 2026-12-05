import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { useFecharTeclado } from "@/components/teclado";

export type OpcaoLista = { value: string; label: string };

export function ListaSelect({
  value,
  onChange,
  options,
  className = "h-11 w-full rounded-xl border border-line bg-surface-2 px-3",
  placeholder = "—",
}: {
  value: string;
  onChange: (value: string) => void;
  options: OpcaoLista[];
  className?: string;
  placeholder?: string;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  const [aberto, setAberto] = useState(false);
  const [caixa, setCaixa] = useState({ top: 0, left: 0, width: 160, maxHeight: 280 });
  const atual = options.find((item) => item.value === value)?.label || (value ? value : placeholder);
  useFecharTeclado(aberto, () => setAberto(false));

  function abrir() {
    const box = botao.current?.getBoundingClientRect();
    if (!box) return;
    const largura = Math.max(box.width, 148);
    const altura = Math.min(options.length * 44 + 12, 280);
    let left = box.left;
    if (left + largura > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - largura);
    let top = box.bottom + 6;
    if (top + altura > window.innerHeight - 8) top = Math.max(8, box.top - 6 - altura);
    setCaixa({ top, left, width: largura, maxHeight: altura });
    setAberto(true);
  }

  return (
    <>
      <button
        ref={botao}
        type="button"
        data-teclado=""
        className={`campo-foco flex items-center justify-between gap-2 text-left ${className}`}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        onClick={() => (aberto ? setAberto(false) : abrir())}
      >
        <span className={`min-w-0 truncate ${value ? "" : "text-muted"}`}>{atual}</span>
        <ChevronDown className="size-4 shrink-0 text-muted" />
      </button>
      {aberto
        ? createPortal(
            <div
              data-teclado=""
              role="listbox"
              className="fixed z-[80] overflow-y-auto rounded-2xl border border-[#d5dee8] bg-surface p-1.5 shadow-[0_16px_40px_rgba(29,42,58,0.18)]"
              style={{ top: caixa.top, left: caixa.left, width: caixa.width, maxHeight: caixa.maxHeight }}
            >
              {options.map((item) => {
                const escolhida = item.value === value;
                return (
                  <button
                    key={item.value || "vazio"}
                    type="button"
                    role="option"
                    aria-selected={escolhida}
                    onClick={() => {
                      onChange(item.value);
                      setAberto(false);
                    }}
                    className={`block w-full rounded-xl px-3 py-2.5 text-left text-base ${escolhida ? "bg-accent font-semibold text-accent-ink" : "text-fg"}`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
