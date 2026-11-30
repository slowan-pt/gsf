import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCores } from '../stores/temaStore';
import { corIcone } from '../lib/tema';
import { avisar } from '../stores/avisoStore';
import { registrarAuditoria } from '../lib/auditoria';
import { getClubeAtivoId } from '../lib/contextoAtual';
import { PERFIS_EDITAVEIS } from '../lib/permissoesRemotas';
import { permissoesDoPerfil } from '../lib/permissoes';
import {
  MENUS_CONFIGURAVEIS, menuFixo, menuPermitido, menuVisivel, carregarMenusOcultos, salvarMenusOcultos, type MenusOcultos,
} from '../lib/menusPerfil';

const mesmaLista = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const PERFIS_MENUS = [
  { chave: 'admin_ti', rotulo: 'Admin TI' },
  ...PERFIS_EDITAVEIS.filter((perfil) => perfil.chave !== 'responsavel')
    .map((perfil) => perfil.chave === 'usuario_pais' ? { ...perfil, rotulo: 'Pais e responsáveis' } : perfil),
  { chave: 'usuario_associacao', rotulo: 'Associação' },
  { chave: 'usuario_aventureiro', rotulo: 'Aventureiro' },
];

/** Admin do clube: escolhe quais menus da Início cada tipo de perfil enxerga. */
export function PainelMenusPerfil() {
  const cores = useCores();
  const clubeId = getClubeAtivoId();
  const [salvos, setSalvos] = useState<MenusOcultos>({});
  const [edicao, setEdicao] = useState<MenusOcultos>({});
  const [aberto, setAberto] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [largura, setLargura] = useState(0);

  useFocusEffect(useCallback(() => {
    let ativo = true;
    (async () => {
      setCarregando(true);
      const atual = await carregarMenusOcultos(clubeId);
      if (!ativo) return;
      setSalvos(atual);
      setEdicao(JSON.parse(JSON.stringify(atual)));
      setCarregando(false);
    })();
    return () => { ativo = false; };
  }, [clubeId]));

  function alternar(perfil: string, menu: string) {
    setEdicao((atual) => {
      const lista = atual[perfil] ?? [];
      return { ...atual, [perfil]: lista.includes(menu) ? lista.filter((m) => m !== menu) : [...lista, menu] };
    });
  }

  function marcarTodos(perfil: string, visivel: boolean) {
    const permissoes = new Set(permissoesDoPerfil(perfil));
    const alteraveis = new Set(MENUS_CONFIGURAVEIS
      .filter((menu) => menuPermitido(menu, perfil, permissoes) && !menuFixo(menu, perfil)).map((menu) => menu.id));
    setEdicao((atual) => {
      const mantidos = (atual[perfil] ?? []).filter((id) => !alteraveis.has(id));
      return { ...atual, [perfil]: visivel ? mantidos : [...mantidos, ...alteraveis] };
    });
  }

  async function salvar(perfil: string, rotulo: string) {
    if (!clubeId) return;
    setSalvando(perfil);
    try {
      const novo: MenusOcultos = { ...salvos, [perfil]: edicao[perfil] ?? [] };
      if ((novo[perfil] ?? []).length === 0) delete novo[perfil];
      await salvarMenusOcultos(clubeId, novo);
      registrarAuditoria({
        acao: 'menus_perfil_alterados', entidade: 'clubes', entidadeId: String(clubeId),
        antes: { ocultos: salvos[perfil] ?? [] }, depois: { ocultos: edicao[perfil] ?? [] },
        metadata: { perfil: rotulo },
      });
      setSalvos(novo);
      avisar(`Menus de ${rotulo} salvos. Quem já está logado vê a mudança na próxima abertura do app.`, 'sucesso', 'Pronto');
    } catch (e: any) {
      avisar(e?.message ?? 'Não foi possível salvar. Aplique a migration 152 no banco.', 'erro', 'Erro');
    } finally {
      setSalvando(null);
    }
  }

  const texto = { color: cores.texto };
  const suave = { color: cores.textoSecundario };
  const colunasPerfis = Math.max(1, Math.min(4, Math.floor((largura + 10) / 225)));
  const larguraInterna = largura - 30;
  const colunasMenus = Math.max(1, Math.min(4, Math.floor((larguraInterna + 10) / 160)));
  const larguraPerfil = colunasPerfis > 1 ? Math.floor((largura - 10 * (colunasPerfis - 1)) / colunasPerfis) : '100%' as const;
  const larguraMenu = colunasMenus > 1 ? Math.floor((larguraInterna - 10 * (colunasMenus - 1)) / colunasMenus) : '100%' as const;

  if (carregando) return <ActivityIndicator style={{ marginTop: 40 }} color={corIcone(cores)} />;

  return (
    <View style={s.conteudo} onLayout={({ nativeEvent }) => setLargura(nativeEvent.layout.width)}>
      <Text style={[s.ajuda, suave]}>
        Escolha quais menus permitidos para cada perfil aparecem no Início e na barra inferior deste clube. Para alterar as permissões do perfil, use a aba Permissões.
      </Text>

      <View style={s.grade}>
      {PERFIS_MENUS.map((perfil) => {
        const ocultos = edicao[perfil.chave] ?? [];
        const permissoes = new Set(permissoesDoPerfil(perfil.chave));
        const visiveis = MENUS_CONFIGURAVEIS.filter((menu) => menuVisivel(menu, perfil.chave, permissoes, edicao)).length;
        const alterado = !mesmaLista(ocultos, salvos[perfil.chave] ?? []);
        const expandido = aberto === perfil.chave;
        return (
          <View key={perfil.chave} style={[s.card, { width: expandido ? '100%' : larguraPerfil, backgroundColor: cores.cartao, borderColor: cores.borda }]}>
            <TouchableOpacity style={s.cardTopo} activeOpacity={0.8} onPress={() => setAberto(expandido ? null : perfil.chave)}>
              <View style={{ flex: 1 }}>
                <Text style={[s.perfil, texto]}>{perfil.rotulo}</Text>
                <Text style={[s.sub, suave]}>
                  {visiveis} {visiveis === 1 ? 'menu visível' : 'menus visíveis'}{alterado ? ' · não salvo' : ''}
                </Text>
              </View>
              <Ionicons name={expandido ? 'chevron-up' : 'chevron-down'} size={20} color={cores.textoSecundario} />
            </TouchableOpacity>

            {expandido && (
              <View style={[s.corpo, { borderTopColor: cores.borda }]}>
                {perfil.chave !== 'admin_ti' && <View style={s.atalhos}>
                  <TouchableOpacity disabled={!!salvando} onPress={() => marcarTodos(perfil.chave, true)}><Text style={[s.atalho, { color: cores.acento }]}>Mostrar permitidos</Text></TouchableOpacity>
                  <TouchableOpacity disabled={!!salvando} onPress={() => marcarTodos(perfil.chave, false)}><Text style={[s.atalho, { color: cores.acento }]}>Ocultar opcionais</Text></TouchableOpacity>
                </View>}
                <View style={s.gradeMenus}>
                {MENUS_CONFIGURAVEIS.map((m) => {
                  const permitido = menuPermitido(m, perfil.chave, permissoes);
                  const fixo = menuFixo(m, perfil.chave);
                  const visivel = menuVisivel(m, perfil.chave, permissoes, edicao);
                  const bloqueado = !permitido || fixo || !!salvando;
                  return (
                    <TouchableOpacity
                      key={m.id} style={[s.linha, { width: larguraMenu }]} activeOpacity={0.7}
                      disabled={bloqueado}
                      onPress={() => alternar(perfil.chave, m.id)}
                      accessibilityRole="checkbox" accessibilityState={{ checked: visivel, disabled: bloqueado }}
                    >
                      <Ionicons name={!permitido ? 'lock-closed-outline' : visivel ? 'checkbox' : 'square-outline'} size={23} color={corIcone(cores)} />
                      <Ionicons name={m.icon as any} size={18} color={cores.textoSecundario} />
                      <View style={s.menuTexto}>
                        <Text style={[s.rotulo, texto, !visivel && { opacity: 0.55 }]}>{m.label}</Text>
                        {!permitido || fixo ? <Text style={[s.estadoMenu, suave]}>{permitido ? 'Fixo' : 'Sem acesso'}</Text> : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
                </View>
                {perfil.chave === 'admin_clube' ? <Text style={[s.ajuda, suave, { marginTop: 6 }]}>O menu Modelos nunca é escondido do Admin do clube.</Text> : null}

                <TouchableOpacity
                  style={[s.botaoSalvar, (!alterado || salvando === perfil.chave) && { opacity: 0.5 }]}
                  disabled={!alterado || !!salvando}
                  onPress={() => salvar(perfil.chave, perfil.rotulo)}
                >
                  {salvando === perfil.chave ? <ActivityIndicator color="#fff" /> : <Ionicons name="save-outline" size={18} color="#fff" />}
                  <Text style={s.botaoSalvarTexto}>Salvar</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        );
      })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  conteudo: { gap: 10 },
  grade: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 10 },
  gradeMenus: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, paddingTop: 4 },
  ajuda: { fontSize: 12, lineHeight: 17, marginBottom: 4 },
  card: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  cardTopo: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  perfil: { fontSize: 16, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  corpo: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingBottom: 14 },
  atalhos: { flexDirection: 'row', gap: 18, paddingVertical: 10 },
  atalho: { fontSize: 13, fontWeight: '800' },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingVertical: 5 },
  menuTexto: { flex: 1, minWidth: 0 },
  rotulo: { fontSize: 14, fontWeight: '700' },
  estadoMenu: { fontSize: 11 },
  botaoSalvar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#7c39e7', borderRadius: 22, padding: 12, marginTop: 10 },
  botaoSalvarTexto: { color: '#fff', fontWeight: '800' },
});
