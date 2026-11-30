import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { type Permissao } from '../lib/permissoes';
import { useCores } from '../stores/temaStore';
import { corIcone } from '../lib/tema';
import { avisar, useAvisoStore } from '../stores/avisoStore';
import { registrarAuditoria } from '../lib/auditoria';
import { chaveSub } from '../lib/subpermissoes';
import {
  PERFIS_EDITAVEIS, PERMISSOES_EDITAVEIS, PERMISSOES_TRAVADAS,
  lerMatrizParaEdicao, padraoDoPerfil, restaurarPadraoDoPerfil, salvarPermissoesDoPerfil,
} from '../lib/permissoesRemotas';

const mesmoConjunto = (a: Permissao[], b: Permissao[]) =>
  a.length === b.length && a.every((p) => b.includes(p));

/** Admin TI: liga e desliga, por tipo de acesso, o que cada um pode fazer no app. Vive em Modelos → Permissões. */
export function PainelPermissoes() {
  const cores = useCores();
  const [salvas, setSalvas] = useState<Record<string, Permissao[]>>({});
  const [edicao, setEdicao] = useState<Record<string, Permissao[]>>({});
  const [aberto, setAberto] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [largura, setLargura] = useState(0);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const matriz = await lerMatrizParaEdicao();
      setSalvas(matriz);
      setEdicao(JSON.parse(JSON.stringify(matriz)));
    } catch (e: any) {
      avisar(e?.message ?? 'Não foi possível carregar as permissões. Aplique a migration 127 no banco.', 'erro', 'Erro');
    } finally {
      setCarregando(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { carregar(); }, [carregar]));

  /** Liga/desliga uma permissão sem subitens, ou o grupo inteiro (todas as ações de uma vez). */
  function alternar(perfil: string, permissao: Permissao) {
    if ((PERMISSOES_TRAVADAS[perfil] ?? []).includes(permissao as any)) return;
    const grupo = PERMISSOES_EDITAVEIS.find((p) => p.chave === permissao);
    const acoes = (grupo?.subs ?? []).map((sub) => chaveSub(grupo!.chave, sub.chave) as Permissao);
    setEdicao((atual) => {
      const lista = atual[perfil] ?? [];
      if (acoes.length === 0) {
        return { ...atual, [perfil]: lista.includes(permissao) ? lista.filter((p) => p !== permissao) : [...lista, permissao] };
      }
      const ativo = acoes.some((a) => lista.includes(a));
      const semGrupo = lista.filter((p) => p !== permissao && !acoes.includes(p));
      return { ...atual, [perfil]: ativo ? semGrupo : [...semGrupo, permissao, ...acoes] };
    });
  }

  /** Liga/desliga uma ação do grupo, sem mexer nas outras. O grupo fica ativo enquanto houver ao menos uma ação. */
  function alternarAcao(perfil: string, grupo: Permissao, acao: Permissao) {
    if ((PERMISSOES_TRAVADAS[perfil] ?? []).includes(grupo as any)) return;
    const todas = (PERMISSOES_EDITAVEIS.find((p) => p.chave === grupo)?.subs ?? []).map((sub) => chaveSub(grupo, sub.chave) as Permissao);
    setEdicao((atual) => {
      const lista = atual[perfil] ?? [];
      const nova = lista.includes(acao) ? lista.filter((p) => p !== acao) : [...lista, acao];
      const algumaMarcada = todas.some((a) => nova.includes(a));
      const semGrupo = nova.filter((p) => p !== grupo);
      return { ...atual, [perfil]: algumaMarcada ? [...semGrupo, grupo] : semGrupo };
    });
  }

  async function salvar(perfil: string, rotulo: string) {
    setSalvando(perfil);
    try {
      await salvarPermissoesDoPerfil(perfil, edicao[perfil] ?? []);
      registrarAuditoria({
        acao: 'permissoes_perfil_alteradas', entidade: 'perfil_permissoes', entidadeId: perfil,
        antes: { permissoes: salvas[perfil] ?? [] }, depois: { permissoes: edicao[perfil] ?? [] },
        metadata: { perfil: rotulo },
      });
      setSalvas((s) => ({ ...s, [perfil]: [...(edicao[perfil] ?? [])] }));
      avisar(`Permissões de ${rotulo} salvas. Quem já está logado recebe na próxima abertura do app.`, 'sucesso', 'Pronto');
    } catch (e: any) {
      avisar(e?.message ?? 'Não foi possível salvar.', 'erro', 'Erro');
    } finally {
      setSalvando(null);
    }
  }

  function confirmarRestaurar(perfil: string, rotulo: string) {
    useAvisoStore.getState().mostrar({
      titulo: 'Restaurar padrão?',
      mensagem: `As permissões de ${rotulo} voltam ao padrão de fábrica.`,
      tipo: 'info',
      botoes: [
        { texto: 'Cancelar', estilo: 'cancelar' },
        {
          texto: 'Restaurar', estilo: 'padrao',
          onPress: async () => {
            try {
              await restaurarPadraoDoPerfil(perfil);
              await carregar();
            } catch (e: any) {
              avisar(e?.message ?? 'Não foi possível restaurar.', 'erro', 'Erro');
            }
          },
        },
      ],
    });
  }

  const texto = { color: cores.texto };
  const suave = { color: cores.textoSecundario };
  const colunasPerfis = Math.max(1, Math.min(4, Math.floor((largura + 10) / 225)));
  const larguraInterna = largura - 30;
  const colunasPermissoes = Math.max(1, Math.min(3, Math.floor((larguraInterna + 10) / 280)));
  const larguraPerfil = colunasPerfis > 1 ? Math.floor((largura - 10 * (colunasPerfis - 1)) / colunasPerfis) : '100%' as const;
  const larguraPermissao = colunasPermissoes > 1 ? Math.floor((larguraInterna - 10 * (colunasPermissoes - 1)) / colunasPermissoes) : '100%' as const;

  return (
    <View>
      {carregando ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={corIcone(cores)} />
      ) : (
        <View style={s.conteudo} onLayout={({ nativeEvent }) => setLargura(nativeEvent.layout.width)}>
          <Text style={[s.ajuda, suave]}>
            Marque o que cada perfil pode fazer. Cada permissão se divide em ações com caixa própria: dá para liberar uma e bloquear outra (ex.: a secretaria edita membros, mas não os exclui). Itens com “Banco” também são exigidos pelo servidor; os demais controlam só o que aparece no app.
            O Admin TI sempre tem acesso total.
          </Text>

          <View style={s.grade}>
          {PERFIS_EDITAVEIS.map((perfil) => {
            const atuais = edicao[perfil.chave] ?? [];
            const alterado = !mesmoConjunto(atuais, salvas[perfil.chave] ?? []);
            const ehPadrao = mesmoConjunto(atuais, padraoDoPerfil(perfil.chave));
            const expandido = aberto === perfil.chave;
            return (
              <View key={perfil.chave} style={[s.card, { width: expandido ? '100%' : larguraPerfil, backgroundColor: cores.cartao, borderColor: cores.borda }]}>
                <TouchableOpacity style={s.cardTopo} activeOpacity={0.8} onPress={() => setAberto(expandido ? null : perfil.chave)}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.perfil, texto]}>{perfil.rotulo}</Text>
                    <Text style={[s.sub, suave]}>
                      {atuais.filter((p) => !p.includes('.')).length} {atuais.filter((p) => !p.includes('.')).length === 1 ? 'permissão' : 'permissões'}{ehPadrao ? ' · padrão' : ' · personalizado'}{alterado ? ' · não salvo' : ''}
                    </Text>
                  </View>
                  <Ionicons name={expandido ? 'chevron-up' : 'chevron-down'} size={20} color={cores.textoSecundario} />
                </TouchableOpacity>

                {expandido && (
                  <View style={[s.corpo, { borderTopColor: cores.borda }]}>
                    <View style={s.grade}>
                    {PERMISSOES_EDITAVEIS.map((p) => {
                      const travada = (PERMISSOES_TRAVADAS[perfil.chave] ?? []).includes(p.chave);
                      const acoes = p.subs.map((sub) => ({ ...sub, chaveCompleta: chaveSub(p.chave, sub.chave) as Permissao }));
                      const marcadas = acoes.filter((a) => atuais.includes(a.chaveCompleta)).length;
                      const marcada = acoes.length > 0 ? marcadas > 0 : atuais.includes(p.chave);
                      const parcial = acoes.length > 0 && marcadas > 0 && marcadas < acoes.length;
                      return (
                        <View key={p.chave} style={[s.grupo, { width: larguraPermissao, borderBottomColor: cores.borda }]}>
                          <TouchableOpacity style={s.linha} activeOpacity={travada ? 1 : 0.7} onPress={() => alternar(perfil.chave, p.chave)}>
                            <Ionicons
                              name={parcial ? 'remove-circle' : marcada ? 'checkbox' : 'square-outline'} size={24}
                              color={travada ? '#9e9e9e' : corIcone(cores)}
                            />
                            <View style={{ flex: 1 }}>
                              <Text style={[s.rotulo, texto]}>
                                {p.rotulo}
                                {p.noBanco ? <Text style={[s.tagBanco, cores.isEscuro && { color: '#9cc2ff' }]}>  Banco</Text> : null}
                                {travada ? <Text style={[s.tagTravada, suave]}>  fixa</Text> : null}
                                {acoes.length > 0 ? <Text style={[s.tagTravada, suave]}>  {marcadas}/{acoes.length}</Text> : null}
                              </Text>
                              <Text style={[s.descricao, suave]}>{p.descricao}</Text>
                            </View>
                          </TouchableOpacity>
                          {acoes.length > 0 ? (
                            <View style={[s.subLista, { borderLeftColor: cores.borda }]}>
                              {acoes.map((a) => {
                                const ligada = atuais.includes(a.chaveCompleta);
                                return (
                                  <TouchableOpacity key={a.chaveCompleta} style={s.subLinha} activeOpacity={travada ? 1 : 0.7} onPress={() => alternarAcao(perfil.chave, p.chave, a.chaveCompleta)} accessibilityRole="checkbox" accessibilityState={{ checked: ligada }}>
                                    <Ionicons name={ligada ? 'checkbox' : 'square-outline'} size={21} color={travada ? '#9e9e9e' : corIcone(cores)} />
                                    <View style={{ flex: 1 }}>
                                      <Text style={[s.subRotulo, texto]}>
                                        {a.rotulo}
                                        {a.noBanco ? <Text style={[s.tagBanco, cores.isEscuro && { color: '#9cc2ff' }]}>  Banco</Text> : null}
                                      </Text>
                                      <Text style={[s.descricao, suave]}>{a.descricao}</Text>
                                    </View>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                    </View>

                    <View style={s.botoes}>
                      <TouchableOpacity
                        style={[s.botaoSalvar, (!alterado || salvando === perfil.chave) && { opacity: 0.5 }]}
                        disabled={!alterado || salvando === perfil.chave}
                        onPress={() => salvar(perfil.chave, perfil.rotulo)}
                      >
                        {salvando === perfil.chave ? <ActivityIndicator color="#fff" /> : <Ionicons name="save-outline" size={18} color="#fff" />}
                        <Text style={s.botaoSalvarTexto}>Salvar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[s.botaoSec, { borderColor: cores.borda }, ehPadrao && !alterado && { opacity: 0.5 }]}
                        disabled={ehPadrao && !alterado}
                        onPress={() => confirmarRestaurar(perfil.chave, perfil.rotulo)}
                      >
                        <Text style={[s.botaoSecTexto, texto]}>Restaurar padrão</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  conteudo: { gap: 10 },
  grade: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  grupo: { borderBottomWidth: StyleSheet.hairlineWidth },
  ajuda: { fontSize: 12, lineHeight: 17, marginBottom: 4 },
  card: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  cardTopo: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  perfil: { fontSize: 16, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  corpo: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingBottom: 14 },
  linha: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10 },
  rotulo: { fontSize: 14, fontWeight: '700' },
  subLista: { marginLeft: 11, paddingLeft: 14, borderLeftWidth: 2, marginBottom: 6 },
  subLinha: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 7 },
  subRotulo: { fontSize: 13, fontWeight: '700' },
  descricao: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  tagBanco: { fontSize: 10, fontWeight: '800', color: '#1565c0' },
  tagTravada: { fontSize: 10, fontWeight: '700' },
  botoes: { flexDirection: 'row', gap: 10, marginTop: 8 },
  botaoSalvar: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#7c39e7', borderRadius: 22, padding: 12 },
  botaoSalvarTexto: { color: '#fff', fontWeight: '800' },
  botaoSec: { flex: 1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12, padding: 12 },
  botaoSecTexto: { fontWeight: '700' },
});
