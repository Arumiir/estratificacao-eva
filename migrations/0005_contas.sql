create table if not exists contas (
  chave text primary key,
  nome text not null,
  senha text not null,
  papel text not null,
  turno text
);
