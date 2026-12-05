import { pares, paresDasEntradas } from "@/components/pares";

export { pares, paresDasEntradas };

export function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function percentualPerda(perdas: number, producao: number) {
  const base = perdas + producao;
  if (base <= 0) return null;
  return (perdas / base) * 100;
}

export function textoPercentual(valor: number | null) {
  if (valor === null) return "—";
  return valor.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export function Girando() {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-28 bottom-24 z-[60] grid place-items-center" role="status" aria-label="Carregando">
      <svg viewBox="0 0 48 48" className="size-12 animate-spin text-accent" aria-hidden="true">
        <circle cx="24" cy="24" r="18" fill="none" stroke="currentColor" strokeWidth="4" opacity="0.22" />
        <path d="M42 24a18 18 0 0 0-18-18" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
    </div>
  );
}
