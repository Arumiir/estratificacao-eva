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

// Cada programa calcula sozinho. A máquina soma os resultados.
// Âmbar é saldo e continua aberto. Verde já foi produzida e sai do total. Sem marca também está aberto.
// Em atraso fica quem tem mais hora sem marcar. Empate: ninguém.
// Um programa tem um número de saldo, mesmo que ele não seja o atrasado.
// Se outro número tem mais hora para produzir, o saldo é o aberto do saldo menos o aberto desse número.
// Se o saldo é o atrasado, ou se empata, o saldo fica só o âmbar.
// Cada programa calcula sozinho, com o número que segura aquele programa.
// A máquina só soma o resultado de cada programa. Um número não segura o outro programa.
// A hora baixada é a verde de quem tem mais aberto nesse programa.
// Se o aberto empata, vale quem fechou mais hora.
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
    const saldoAberto = Math.round(saldoItem.conta.restante * 60);
    const topo = atrasado ? Math.round(atrasado.restante * 60) : saldoAberto;
    if (!atrasado || atrasado.numero === saldoItem.numero.numero || saldoAberto >= topo) {
      saldo = saldoItem.conta.horasSaldo;
    } else {
      const base = contas.find((item) => item.numero.numero === atrasado.numero);
      const abertasMin = Math.round(saldoItem.conta.restanteHora * 60);
      const baseMin = Math.round((base?.conta.restanteHora ?? 0) * 60);
      saldo = Math.max(0, abertasMin - baseMin) / 60;
    }
  }
  let abertoLider: { aberto: number; verde: number } | null = null;
  for (const item of contas) {
    const aberto = Math.round(item.conta.restanteHora * 60);
    const verde = Math.round(item.conta.horasBaixadas * 60);
    if (!abertoLider || aberto > abertoLider.aberto || (aberto === abertoLider.aberto && verde > abertoLider.verde)) {
      abertoLider = { aberto, verde };
    }
  }
  const produzidas = (abertoLider?.verde ?? 0) / 60;
  return {
    produzidas,
    saldo,
    segurando: saldoItem ? { numero: saldoItem.numero.numero, restante: saldo } : null,
    atrasado,
    falta,
    concluido: numeros.length > 0 && numeros.every((numero) => calcNumber(numero).restante <= 0.01),
  };
}
