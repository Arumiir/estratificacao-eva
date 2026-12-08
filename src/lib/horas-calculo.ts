export type DestinoCaixa = "saldo" | "baixada";

export type CaixaHora = {
  destino: DestinoCaixa | null;
  date?: string;
  turno?: string;
  em?: number;
};

export type NumeroHora = {
  numero: string;
  padrao: string;
  totalPares: string;
  paresCheia: string;
  marcadas?: boolean[];
  caixas?: (CaixaHora | DestinoCaixa | null)[];
};

export type ProgramaHora = {
  numeros?: NumeroHora[];
};

export function formatHours(h: number): string {
  if (isNaN(h) || h < 0) return "00:00";
  const t = Math.round(h * 60);
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
}

function parseNum(s: string): number {
  return s ? parseFloat(String(s).replace(",", ".")) || 0 : 0;
}

function lerCaixa(bruto: CaixaHora | DestinoCaixa | null | undefined, marcada = false): CaixaHora | null {
  if (bruto === "saldo" || bruto === "baixada") return { destino: bruto };
  if (bruto && typeof bruto === "object" && (bruto.destino === "saldo" || bruto.destino === "baixada" || bruto.destino === null)) return bruto;
  return marcada ? { destino: "baixada" } : null;
}

export function calcNumber(num: NumeroHora, conta?: (caixa: CaixaHora | null) => boolean) {
  const totalPares = parseNum(num.totalPares);
  const paresCheia = parseNum(num.paresCheia);
  const padrao = parseNum(num.padrao);
  const qtdCheias = paresCheia > 0 ? Math.floor(totalPares / paresCheia) : 0;
  const ultima = paresCheia > 0 ? totalPares % paresCheia : 0;
  const totalCaixas = qtdCheias + (ultima > 0 ? 1 : 0);
  const totalHoras = padrao > 0 ? totalPares / padrao : 0;
  let paresSaldo = 0;
  let paresBaixada = 0;
  for (let i = 0; i < totalCaixas; i++) {
    const caixa = lerCaixa(num.caixas?.[i], !num.caixas && Boolean(num.marcadas?.[i]));
    if (conta && !conta(caixa)) continue;
    const pares = i < qtdCheias ? paresCheia : ultima;
    if (caixa?.destino === "saldo") paresSaldo += pares;
    if (caixa?.destino === "baixada") paresBaixada += pares;
  }
  const horasSaldo = padrao > 0 ? paresSaldo / padrao : 0;
  const horasBaixadas = padrao > 0 ? paresBaixada / padrao : 0;
  const horasProduzidas = horasSaldo + horasBaixadas;
  const restante = Math.max(0, totalHoras - horasProduzidas);
  const restanteHora = Math.max(0, totalHoras - horasBaixadas);
  return { totalHoras, horasProduzidas, horasSaldo, horasBaixadas, restante, restanteHora, totalCaixas, paresCheia, ultima, qtdCheias, totalPares };
}

// Regra única de todo o aplicativo. Todo programa passa por aqui.
// Verde está fechada: conta só como hora e sai do aberto.
// Âmbar e sem marca estão abertas.
// O atraso é quem ainda tem mais hora sem marcar. Empate: ninguém.
// Se outro número está atrasado, o saldo é o aberto de quem tem saldo menos o aberto de quem está atrasado.
// Se não, o saldo é só o âmbar.
// Com saldo e com atraso em outro número, a hora baixada é a verde de quem tem saldo
// mais uma vez só o quanto o mais adiantado passou da verde de quem está atrasado.
// A verde de quem está atrasado não entra. Sem essa diferença, a hora baixada é a verde de quem está atrasado,
// ou a verde do número com mais hora no total quando ninguém está atrasado.
export function calcProgram(prog: ProgramaHora, conta?: (caixa: CaixaHora | null) => boolean) {
  const numeros = prog.numeros || [];
  const contas = numeros.map((numero) => ({ numero, conta: calcNumber(numero, conta) }));
  let lider: { numero: string; restante: number; horasBaixadas: number; totalHoras: number } | null = null;
  for (const item of contas) {
    if (!lider || item.conta.restante > lider.restante) {
      lider = {
        numero: item.numero.numero,
        restante: item.conta.restante,
        horasBaixadas: item.conta.horasBaixadas,
        totalHoras: item.conta.totalHoras,
      };
    }
  }
  const falta = lider?.restante ?? 0;
  let atrasado = lider ? { numero: lider.numero, restante: lider.restante } : null;
  if (lider && contas.every((item) => Math.round(item.conta.restante * 60) === Math.round(lider.restante * 60))) {
    atrasado = null;
  }
  let saldoItem: (typeof contas)[number] | null = null;
  for (const item of contas) {
    if (item.conta.horasSaldo <= 0) continue;
    if (!saldoItem || item.conta.horasSaldo > saldoItem.conta.horasSaldo) saldoItem = item;
  }
  let saldo = 0;
  if (saldoItem) {
    const outroSegura = Boolean(atrasado && atrasado.numero !== saldoItem.numero.numero);
    if (!outroSegura) {
      saldo = saldoItem.conta.horasSaldo;
    } else {
      const base = contas.find((item) => item.numero.numero === atrasado!.numero);
      const abertasMin = Math.round(saldoItem.conta.restanteHora * 60);
      const baseMin = Math.round((base?.conta.restanteHora ?? 0) * 60);
      saldo = Math.max(0, abertasMin - baseMin) / 60;
    }
  }
  const baseMin = atrasado ? Math.round(atrasado.restante * 60) : null;
  const bases = baseMin === null ? [] : contas.filter((item) => Math.round(item.conta.restante * 60) === baseMin);
  const verdeBase = bases.reduce((min, item) => Math.min(min, Math.round(item.conta.horasBaixadas * 60)), Number.POSITIVE_INFINITY);
  const outroSeguraHora = Boolean(saldoItem && atrasado && atrasado.numero !== saldoItem.numero.numero);
  const produzidasMin = outroSeguraHora
    ? Math.round(saldoItem!.conta.horasBaixadas * 60) + contas.reduce((maior, item) => {
        if (item.numero.numero === saldoItem!.numero.numero) return maior;
        if (bases.some((base) => base.numero.numero === item.numero.numero)) return maior;
        return Math.max(maior, Math.round(item.conta.horasBaixadas * 60) - verdeBase);
      }, 0)
    : atrasado
      ? Math.round((contas.find((item) => item.numero.numero === atrasado.numero)?.conta.horasBaixadas ?? 0) * 60)
      : Math.round((contas.reduce((max, item) => (item.conta.totalHoras > max.conta.totalHoras ? item : max), contas[0])?.conta.horasBaixadas ?? 0) * 60);
  const produzidas = produzidasMin / 60;
  return {
    produzidas,
    saldo,
    segurando: saldoItem ? { numero: saldoItem.numero.numero, restante: saldo } : null,
    atrasado,
    falta,
    concluido: numeros.length > 0 && numeros.every((numero) => calcNumber(numero).restante <= 0.01),
  };
}
