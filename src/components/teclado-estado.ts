let fechadorAtual: (() => void) | null = null;

export function tecladoAberto() {
  return fechadorAtual;
}

export function definirFechador(fechar: (() => void) | null) {
  fechadorAtual = fechar;
}
