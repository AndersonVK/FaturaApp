import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { ordenarPorNome } from '../../lib/ordenar';
import { Button, Card, EmptyState, Select, TextInput } from '../../components/ui';
import { formatCentavos } from '../../lib/money';
import { LancamentosDoMes } from './LancamentosDoMes';

/** "Semear" -> "semear", para compor o nome do arquivo sem acento nem espaço. */
function paraNomeDeArquivo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

/** "3 de 4" em vez de "3/4": o Excel converte "3/4" para data (3 de abril). */
function parcelaParaCSV(parcelaAtual?: number, parcelaTotal?: number): string {
  return parcelaAtual && parcelaTotal ? `${parcelaAtual} de ${parcelaTotal}` : '';
}

function valorParaCSV(valorCentavos: number): string {
  return (valorCentavos / 100).toFixed(2).replace('.', ',');
}

function baixarCSV(nomeArquivo: string, linhas: string[][]) {
  const conteudo = linhas
    .map((linha) => linha.map((campo) => `"${campo.replace(/"/g, '""')}"`).join(';'))
    .join('\r\n');
  const blob = new Blob(['﻿' + conteudo], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  a.click();
  URL.revokeObjectURL(url);
}

export function HistoricoPage() {
  const faturas = useLiveQuery(
    () => db.faturas.toArray().then((lista) => lista.sort((a, b) => (a.dataFechamento < b.dataFechamento ? 1 : -1))),
    [],
  );
  const contas = useLiveQuery(() => db.contas.toArray(), []);
  const pessoas = useLiveQuery(() => db.pessoas.toArray().then(ordenarPorNome), []);
  const projetos = useLiveQuery(() => db.projetos.toArray().then(ordenarPorNome), []);
  const cartoes = useLiveQuery(() => db.cartoes.toArray(), []);

  const meses = useMemo(() => [...new Set(faturas?.map((f) => f.mesReferencia))], [faturas]);
  const [mesSelecionado, setMesSelecionado] = useState('todos');
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [mesEditado, setMesEditado] = useState('');
  const [pessoaExportId, setPessoaExportId] = useState('');

  async function salvarMesRef(id: string) {
    if (!/^\d{4}-\d{2}$/.test(mesEditado)) return;
    await db.faturas.update(id, { mesReferencia: mesEditado });
    setEditandoId(null);
  }

  const faturasFiltradas = useMemo(
    () => (mesSelecionado === 'todos' ? faturas ?? [] : (faturas ?? []).filter((f) => f.mesReferencia === mesSelecionado)),
    [faturas, mesSelecionado],
  );

  const idsFaturasFiltradas = useMemo(() => faturasFiltradas.map((f) => f.id), [faturasFiltradas]);

  const lancamentos = useLiveQuery(async () => {
    if (idsFaturasFiltradas.length === 0) return [];
    return db.lancamentosFatura.where('faturaId').anyOf(idsFaturasFiltradas).toArray();
  }, [idsFaturasFiltradas]);

  const lancamentosOrdenados = useMemo(
    () =>
      [...(lancamentos ?? [])].sort(
        (a, b) =>
          a.data.localeCompare(b.data) ||
          a.estabelecimentoOriginal.localeCompare(b.estabelecimentoOriginal, 'pt-BR'),
      ),
    [lancamentos],
  );

  function nomePessoa(id?: string) {
    if (!id) return 'Sem pessoa';
    return pessoas?.find((p) => p.id === id)?.nome ?? 'Pessoa removida';
  }
  function nomeProjeto(id?: string) {
    if (!id) return 'Sem projeto';
    return projetos?.find((p) => p.id === id)?.nome ?? 'Projeto removido';
  }
  function nomeCartao(id: string) {
    return cartoes?.find((c) => c.id === id)?.apelido ?? '?';
  }
  function nomeConta(id: string) {
    return contas?.find((c) => c.id === id)?.apelido ?? '?';
  }

  const totaisPorPessoa = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const l of lancamentos ?? []) {
      const chave = l.pessoaId ?? '__sem_pessoa__';
      mapa.set(chave, (mapa.get(chave) ?? 0) + l.valorCentavos);
    }
    return [...mapa.entries()].sort((a, b) => b[1] - a[1]);
  }, [lancamentos]);

  const totaisPorProjeto = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const l of lancamentos ?? []) {
      const chave = l.projetoId ?? '__sem_projeto__';
      mapa.set(chave, (mapa.get(chave) ?? 0) + l.valorCentavos);
    }
    return [...mapa.entries()].sort((a, b) => b[1] - a[1]);
  }, [lancamentos]);

  // Só as pessoas que aparecem no período filtrado - evita opção que exportaria
  // um arquivo vazio.
  const pessoasComLancamentos = useMemo(
    () => (pessoas ?? []).filter((p) => totaisPorPessoa.some(([id]) => id === p.id)),
    [pessoas, totaisPorPessoa],
  );

  const lancamentosDaPessoa = useMemo(
    () => (pessoaExportId ? lancamentosOrdenados.filter((l) => l.pessoaId === pessoaExportId) : []),
    [lancamentosOrdenados, pessoaExportId],
  );

  const totalDaPessoa = useMemo(
    () => lancamentosDaPessoa.reduce((soma, l) => soma + l.valorCentavos, 0),
    [lancamentosDaPessoa],
  );

  function exportarCSV() {
    const linhas: string[][] = [
      [
        'Data',
        'Mês referência',
        'Conta',
        'Cartão',
        'Estabelecimento',
        'Parcela',
        'Valor',
        'Descrição',
        'Pessoa',
        'Projeto',
        'Origem',
      ],
    ];
    for (const l of lancamentos ?? []) {
      const fatura = faturasFiltradas.find((f) => f.id === l.faturaId);
      linhas.push([
        l.data,
        fatura?.mesReferencia ?? '',
        fatura ? nomeConta(fatura.contaId) : '',
        nomeCartao(l.cartaoId),
        l.estabelecimentoOriginal,
        parcelaParaCSV(l.parcelaAtual, l.parcelaTotal),
        valorParaCSV(l.valorCentavos),
        l.descricao ?? '',
        nomePessoa(l.pessoaId),
        nomeProjeto(l.projetoId),
        l.origemClassificacao,
      ]);
    }
    baixarCSV(`fatura-app-${mesSelecionado}.csv`, linhas);
  }

  /**
   * Exportação de uma pessoa só: como a pessoa é a mesma em todas as linhas,
   * saem também as colunas que não interessam a quem recebe o arquivo (mês,
   * conta, cartão e origem da classificação).
   */
  function exportarCSVDaPessoa() {
    if (!pessoaExportId) return;
    const linhas: string[][] = [['Data', 'Estabelecimento', 'Parcela', 'Valor', 'Descrição', 'Projeto']];
    for (const l of lancamentosDaPessoa) {
      linhas.push([
        l.data,
        l.estabelecimentoOriginal,
        parcelaParaCSV(l.parcelaAtual, l.parcelaTotal),
        valorParaCSV(l.valorCentavos),
        l.descricao ?? '',
        nomeProjeto(l.projetoId),
      ]);
    }
    baixarCSV(`fatura-app-${mesSelecionado}-${paraNomeDeArquivo(nomePessoa(pessoaExportId))}.csv`, linhas);
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">Histórico de faturas</h2>

      <Card className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Select value={mesSelecionado} onChange={(e) => setMesSelecionado(e.target.value)} className="flex-1">
            <option value="todos">Todos os meses</option>
            {meses.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
          <Button variant="secondary" onClick={exportarCSV} disabled={(lancamentos?.length ?? 0) === 0}>
            Exportar CSV
          </Button>
        </div>

        {pessoasComLancamentos.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Exportar só uma pessoa, com as colunas Data, Estabelecimento, Parcela, Valor, Descrição e Projeto.
            </p>
            <div className="flex items-center gap-3">
              <Select
                value={pessoaExportId}
                onChange={(e) => setPessoaExportId(e.target.value)}
                className="flex-1"
              >
                <option value="">Selecione a pessoa...</option>
                {pessoasComLancamentos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                onClick={exportarCSVDaPessoa}
                disabled={lancamentosDaPessoa.length === 0}
              >
                Exportar
              </Button>
            </div>
            {pessoaExportId && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lancamentosDaPessoa.length} lançamento(s) · {formatCentavos(totalDaPessoa)}
              </p>
            )}
          </div>
        )}
      </Card>

      {faturasFiltradas.length === 0 && <EmptyState>Nenhuma fatura importada ainda.</EmptyState>}

      <div className="grid gap-4 md:grid-cols-2">
        {totaisPorPessoa.length > 0 && (
          <Card>
            <h3 className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">Total por pessoa</h3>
            <div className="flex flex-col gap-1">
              {totaisPorPessoa.map(([pessoaId, total]) => (
                <div key={pessoaId} className="flex justify-between gap-4 text-sm">
                  <span>{pessoaId === '__sem_pessoa__' ? 'Sem pessoa' : nomePessoa(pessoaId)}</span>
                  <span className="font-medium tabular-nums">{formatCentavos(total)}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {totaisPorProjeto.length > 0 && (
          <Card>
            <h3 className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">Total por projeto</h3>
            <div className="flex flex-col gap-1">
              {totaisPorProjeto.map(([projetoId, total]) => (
                <div key={projetoId} className="flex justify-between gap-4 text-sm">
                  <span>{projetoId === '__sem_projeto__' ? 'Sem projeto' : nomeProjeto(projetoId)}</span>
                  <span className="font-medium tabular-nums">{formatCentavos(total)}</span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {faturasFiltradas.map((fatura) => (
          <Card key={fatura.id}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-medium">
                {nomeConta(fatura.contaId)} · {fatura.mesReferencia}
              </p>
              {editandoId !== fatura.id && (
                <button
                  className="text-xs text-brand-600 underline dark:text-brand-500"
                  onClick={() => {
                    setEditandoId(fatura.id);
                    setMesEditado(fatura.mesReferencia);
                  }}
                >
                  Editar mês
                </button>
              )}
            </div>
            {editandoId === fatura.id && (
              <div className="mt-2 flex gap-2">
                <TextInput type="month" value={mesEditado} onChange={(e) => setMesEditado(e.target.value)} className="flex-1" />
                <Button onClick={() => salvarMesRef(fatura.id)}>Salvar</Button>
                <Button variant="secondary" onClick={() => setEditandoId(null)}>
                  Cancelar
                </Button>
              </div>
            )}
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Fechamento {fatura.dataFechamento} · Vencimento {fatura.dataVencimento} · Total{' '}
              {formatCentavos(fatura.totalFaturaCentavos)}
            </p>
          </Card>
        ))}
      </div>

      {lancamentosOrdenados.length > 0 && (
        <LancamentosDoMes
          lancamentos={lancamentosOrdenados}
          pessoas={pessoas ?? []}
          projetos={projetos ?? []}
          nomeCartao={nomeCartao}
          subtitulo={mesSelecionado === 'todos' ? 'Todos os meses' : mesSelecionado}
        />
      )}
    </div>
  );
}
