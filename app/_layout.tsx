import { rotaDaNotificacao } from '../src/lib/notificacaoRota';
import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { Stack, router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as Font from 'expo-font';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { useAuthStore } from '../src/stores/authStore';
import { useContextoStore } from '../src/stores/contextoStore';
import { getDB } from '../src/lib/database';
import NetInfo from '@react-native-community/netinfo';
import { agendarEnvioFila, puxarDeSupabase, sincronizarTudo } from '../src/lib/sync';
import { carregarMatrizPermissoes } from '../src/lib/permissoesRemotas';
import { carregarMenusOcultos } from '../src/lib/menusPerfil';
import {
  baixarTudo, cargaEstaRodando, ETAPAS_CARGA, marcarCargaSemPendencias, marcarTelaCargaExibida,
  primeiraCargaConcluida, telaCargaJaExibida, temCargaPendente,
} from '../src/lib/primeiraCarga';
import { KeyboardViewportGuard } from '../src/components/KeyboardViewportGuard';
import { OverscrollGuard } from '../src/components/OverscrollGuard';
import { AvisoModal } from '../src/components/AvisoModal';
import { useSincroniaStore } from '../src/stores/sincroniaStore';
import { useAparenciaStore } from '../src/stores/aparenciaStore';
import { useCores, useTemaStore } from '../src/stores/temaStore';
import { popularBancoDeDados } from '../src/lib/seed_local';
import { registrarTokenPush } from '../src/lib/notifications';
import { reagendarLembreteLerHoje } from '../src/lib/lembreteLerHoje';
import { registrarPWA } from '../src/lib/pwa';
import { instalarFontesAtividadesWeb } from '../src/lib/paletaAtividades';
import { supabase } from '../src/lib/supabase';
import { getClubeAtivoId } from '../src/lib/contextoAtual';
import { verificarAtualizacaoObrigatoria } from '../src/lib/atualizacaoApp';
import { AtualizacaoObrigatoria } from '../src/components/AtualizacaoObrigatoria';
import { LogoClube } from '../src/components/LogoClube';

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

/** Tempo máximo segurando a tela de progresso antes de liberar o app. */
const LIMITE_ESPERA_CARGA_MS = 20_000;

const estilosCarga = StyleSheet.create({
  tela: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: '#7c39e7',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    zIndex: 1000,
    elevation: 1000,
  },
  titulo: { color: '#fff', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  sub: { color: 'rgba(255,255,255,0.85)', fontSize: 13, textAlign: 'center', marginTop: 8, marginBottom: 26, lineHeight: 19 },
  barraFundo: { width: '100%', height: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' },
  barraPreenchida: { height: '100%', borderRadius: 999, backgroundColor: '#f39c12' },
  etapa: { color: '#fff', fontSize: 13, fontWeight: '700', marginTop: 16, textAlign: 'center' },
});

export default function RootLayout() {
  const caminho = usePathname();
  const coresTema = useCores();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.backgroundColor = coresTema.fundo;
    document.body.style.backgroundColor = coresTema.fundo;
  }, [coresTema.fundo]);
  const [pronto, setPronto] = useState(false);
  const [cargaInicial, setCargaInicial] = useState<{ feitas: number; total: number; rotulo: string } | null>(null);
  const carregarUsuario = useAuthStore((s) => s.carregarUsuario);
  const usuario = useAuthStore((s) => s.usuario);
  const clubeAvisosId = useContextoStore((s) => s.contextoAtivo?.clube_id);
  useEffect(() => {
    if (clubeAvisosId) void carregarMenusOcultos(clubeAvisosId);
  }, [clubeAvisosId]);
  const carregarContextos = useContextoStore((s) => s.carregarContextos);
  const notifListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);
  // Avança sozinha por 20s, sem depender de quantas etapas realmente terminaram
  // — dá a sensação de progresso constante mesmo quando uma etapa pesada demora.
  const progressoBarra = useRef(new Animated.Value(0)).current;

  /**
   * Primeira abertura: mostra a barra de progresso sobre o app e segura por até
   * 20s. Passando disso, libera o uso e o download continua sozinho, se
   * retentando quantas vezes for preciso — o usuário nunca precisa fechar e
   * reabrir o app para completar o que faltou.
   */
  async function rodarPrimeiraCarga() {
    // Marca de imediato: essa tela cheia só pode aparecer uma vez na vida do
    // app, tenha o download terminado a tempo ou não.
    await marcarTelaCargaExibida();
    setCargaInicial({ feitas: 0, total: ETAPAS_CARGA.length, rotulo: 'Iniciando...' });
    progressoBarra.setValue(0);
    Animated.timing(progressoBarra, {
      toValue: 100,
      duration: LIMITE_ESPERA_CARGA_MS,
      useNativeDriver: false,
    }).start();
    // Depois de liberada, a tela cheia não pode voltar: o download segue em segundo
    // plano e continua avisando o progresso, o que reabria a tela e travava o app.
    let telaLiberada = false;
    const liberarTela = setTimeout(() => {
      telaLiberada = true;
      setCargaInicial(null);
    }, LIMITE_ESPERA_CARGA_MS);

    const sincronia = useSincroniaStore.getState();

    // Libera assim que o essencial (nomes, pontuação, classes) chegar — não faz
    // sentido segurar o usuário esperando documentos e fichas.
    let liberarPorEssenciais: (() => void) | null = null;
    const essenciaisProntos = new Promise<'essenciais'>((resolve) => {
      liberarPorEssenciais = () => resolve('essenciais');
    });

    const carga = baixarTudo(
      ({ feitas, total, rotulo }) => {
        if (!telaLiberada) setCargaInicial({ feitas, total, rotulo });
        sincronia.atualizarProgressoCarga(feitas, total, rotulo);
      },
      () => liberarPorEssenciais?.()
    );

    let desfecho: 'completo' | 'essenciais' | 'tempo' = 'tempo';
    try {
      desfecho = await Promise.race([
        carga.then(() => 'completo' as const),
        essenciaisProntos,
        new Promise<'tempo'>((resolve) => setTimeout(() => resolve('tempo'), LIMITE_ESPERA_CARGA_MS)),
      ]);
    } finally {
      clearTimeout(liberarTela);
      telaLiberada = true;
      // Acontecendo o que acontecer, a tela de progresso sai. Nunca deixar o
      // usuário preso esperando por um erro inesperado.
      setCargaInicial(null);
    }
    const terminouATempo = desfecho === 'completo';

    if (terminouATempo) {
      sincronia.finalizarCargaSegundoPlano(true);
      sincronizarTudo().catch(() => {});
      return;
    }

    // Ainda baixando: acompanha até o fim em silêncio, sem travar nada.
    sincronia.iniciarCargaSegundoPlano();
    carga
      .then((completa) => useSincroniaStore.getState().finalizarCargaSegundoPlano(completa))
      .catch(() => useSincroniaStore.getState().finalizarCargaSegundoPlano(false))
      .finally(() => sincronizarTudo().catch(() => {}));
  }

  /**
   * Retoma o que faltou da carga inicial SEM mostrar a tela cheia — só a tarja
   * discreta. Usado quando a tela de progresso já apareceu antes (em outra
   * abertura do app) mas o download não tinha terminado.
   */
  function retomarCargaEmSegundoPlano() {
    if (cargaEstaRodando()) return;
    const sincronia = useSincroniaStore.getState();
    sincronia.iniciarCargaSegundoPlano();
    baixarTudo(({ feitas, total, rotulo }) =>
      useSincroniaStore.getState().atualizarProgressoCarga(feitas, total, rotulo)
    )
      .then((completa) => useSincroniaStore.getState().finalizarCargaSegundoPlano(completa))
      .catch(() => useSincroniaStore.getState().finalizarCargaSegundoPlano(false));
  }

  useEffect(() => {
    registrarPWA();
    if (Platform.OS === 'web') {
      instalarFontesAtividadesWeb();
    }

    async function init() {
      // Antes de qualquer outra coisa: se a Play Store tiver uma versão mais
      // nova, essa chamada trava aqui até o usuário atualizar (fluxo
      // "immediate" do Play Core — tela cheia da própria loja, sem sair do
      // app). Splash screen ainda está visível nesse momento.
      await verificarAtualizacaoObrigatoria();

      if (Platform.OS !== 'web') {
        await Font.loadAsync(Ionicons.font);
      }
      if (Platform.OS !== 'web') {
        const db = await getDB();
        await popularBancoDeDados();
        // Sobrou coisa na fila da sessão anterior? Mostra a tarja já na abertura.
        const pendentes = await db.getFirstAsync<{ total: number }>('SELECT COUNT(*) as total FROM fila_sync');
        if ((pendentes?.total ?? 0) > 0) useSincroniaStore.getState().marcarLocal(pendentes!.total);
      }
      await carregarUsuario();
      const usuarioAtual = useAuthStore.getState().usuario;
      if (usuarioAtual) {
        await useContextoStore.getState().carregarContextos(usuarioAtual).catch(() => {});
      }
      setPronto(true);
      await SplashScreen.hideAsync();

      if (Platform.OS !== 'web') {
        const jaCarregou = await primeiraCargaConcluida();
        const jaExibiuTela = await telaCargaJaExibida();
        const temUsuario = !!useAuthStore.getState().usuario;
        if (!jaCarregou && !jaExibiuTela && temUsuario) {
          // Sem await: a barra aparece sobre o app e se resolve sozinha.
          void rodarPrimeiraCarga();
        } else {
          // Tela cheia já foi mostrada antes (ou nem precisa) — no máximo a
          // tarja discreta retoma o que faltou, nunca a tela de progresso de novo.
          if (!jaCarregou && temUsuario) {
            retomarCargaEmSegundoPlano();
          } else if (jaCarregou) {
            // Sem isso, a lista de etapas pendentes (em memória) começa cheia
            // de novo a cada abertura, e o primeiro "voltou pro app" ou
            // "internet reconectou" reacende a tarja "Baixando X/9" achando
            // que falta baixar tudo, mesmo com os dados já completos.
            marcarCargaSemPendencias();
          }
          puxarDeSupabase()
            .then(() => sincronizarTudo())
            .catch(() => {});
        }
      }
    }
    init().catch(async (error) => {
      console.warn('Falha ao inicializar app:', error);
      setPronto(true);
      await SplashScreen.hideAsync();
    });
  }, []);

  // Registra token quando o usuário fizer login
  useEffect(() => {
    if (!usuario?.id) return;
    registrarTokenPush(usuario.id);
    carregarContextos(usuario).catch(() => {});
    // Cor do cabeçalho é por usuário (ver Aparência) — carrega uma vez aqui
    // pra ficar igual em todas as telas, em vez de cada tela buscar (ou não
    // buscar) por conta própria.
    useAparenciaStore.getState().carregar(usuario.id);
    // Modo escuro também é por usuário — mesmo raciocínio.
    useTemaStore.getState().carregar(usuario.id);
    // Permissões por perfil (editáveis pelo Admin TI) — sem rede usa a última cópia.
    carregarMatrizPermissoes().catch(() => {});
  }, [usuario?.id]);

  // Revalida o perfil e o contexto quando o clube muda o acesso em outra sessão.
  useEffect(() => {
    if (!usuario?.id) return;
    const userId = usuario.id;
    let ativo = true;
    let consultando = false;
    async function atualizarAcesso() {
      if (!ativo || consultando) return;
      consultando = true;
      try {
        const { data, error } = await supabase.from('usuarios').select('*').eq('id', userId).maybeSingle();
        const sessao = useAuthStore.getState();
        if (error || !data || !ativo || sessao.usuario?.id !== userId) return;
        const atualizado = { ...sessao.usuario, ...data };
        sessao.atualizarUsuarioLocal(atualizado);
        await useContextoStore.getState().carregarContextos(atualizado);
      } finally {
        consultando = false;
      }
    }
    const revalidar = () => { void atualizarAcesso().catch(() => {}); };
    const canal = supabase.channel('acesso-membro:' + userId)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'usuarios', filter: 'id=eq.' + userId }, revalidar)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'usuario_clubes', filter: 'usuario_id=eq.' + userId }, revalidar)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'usuario_clubes', filter: 'usuario_id=eq.' + userId }, revalidar)
      .subscribe((status) => { if (status === 'SUBSCRIBED') revalidar(); });
    const appState = AppState.addEventListener('change', (estado) => { if (estado === 'active') revalidar(); });
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('focus', revalidar);
    return () => {
      ativo = false;
      appState.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.removeEventListener('focus', revalidar);
      void supabase.removeChannel(canal);
    };
  }, [usuario?.id]);

  // Lembrete diário de estudo (Ler hoje): reagenda no login, ao trocar de contexto e ao voltar ao app.
  const dbvLembrete = useContextoStore((s) => s.contextoAtivo?.membro_id) ?? usuario?.dbv_id ?? null;
  useEffect(() => {
    if (Platform.OS === 'web' || !usuario?.id) return;
    const reagendar = () => reagendarLembreteLerHoje(getClubeAtivoId(), dbvLembrete);
    reagendar();
    const sub = AppState.addEventListener('change', (estado) => { if (estado === 'active') reagendar(); });
    return () => sub.remove();
  }, [usuario?.id, dbvLembrete]);

  // Numa instalação nova o usuário ainda não está logado quando o app abre, então
  // a carga completa acontece aqui, logo depois do primeiro login.
  useEffect(() => {
    if (Platform.OS === 'web' || !pronto || !usuario?.id || cargaInicial) return;
    let cancelado = false;
    (async () => {
      await carregarContextos(usuario).catch(() => {});
      if (await primeiraCargaConcluida()) { marcarCargaSemPendencias(); return; }
      if (cancelado) return;
      if (await telaCargaJaExibida()) {
        // A tela cheia já apareceu numa abertura anterior — não mostra de novo,
        // só retoma o que faltou pela tarja discreta.
        retomarCargaEmSegundoPlano();
        return;
      }
      // Mesmo fluxo da abertura: barra por até 20s e, se precisar, continua
      // baixando em segundo plano. A barra é sobreposta, então a navegação
      // recém-criada pelo login não é desmontada.
      await rodarPrimeiraCarga();
    })();
    return () => { cancelado = true; };
  }, [usuario?.id, pronto]);

  // Logout automático por inatividade foi removido: agora a sessão só encerra
  // quando o usuário toca em "Sair" (ou quando a sessão expira no servidor).

  // Mantém app e servidor em dia: envia o que estiver pendente na fila e puxa
  // novidades sempre que o app volta pro primeiro plano ou a internet retorna.
  useEffect(() => {
    if (Platform.OS === 'web' || !usuario) return;

    const sincronizar = () => {
      agendarEnvioFila(200);
      // Ficou faltando algo da carga inicial? Retoma sozinho — nunca dependemos
      // de o usuário fechar e abrir o app de novo. Mas só se não houver um
      // download já em curso, senão o aviso reinicia a cada evento de rede.
      if (temCargaPendente() && !cargaEstaRodando()) {
        const sincronia = useSincroniaStore.getState();
        sincronia.iniciarCargaSegundoPlano();
        baixarTudo(({ feitas, total, rotulo }) =>
          useSincroniaStore.getState().atualizarProgressoCarga(feitas, total, rotulo)
        )
          .then((completa) => useSincroniaStore.getState().finalizarCargaSegundoPlano(completa))
          .catch(() => useSincroniaStore.getState().finalizarCargaSegundoPlano(false));
        return;
      }
      puxarDeSupabase().catch(() => {});
    };

    const subApp = AppState.addEventListener('change', (estado) => {
      if (estado === 'active') sincronizar();
    });
    const cancelarNet = NetInfo.addEventListener((estado) => {
      if (estado.isConnected) agendarEnvioFila(200);
    });

    return () => {
      subApp.remove();
      cancelarNet();
    };
  }, [usuario?.id]);

  // Checa atualização obrigatória também ao voltar do segundo plano — não só
  // na abertura a frio — para pegar uma versão nova publicada enquanto o app
  // já estava aberto em background.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (estado) => {
      if (estado === 'active') verificarAtualizacaoObrigatoria();
    });
    return () => sub.remove();
  }, []);

  // Listeners de notificação
  useEffect(() => {
    // Notificação recebida com app aberto (apenas mostra — handler já configurado)
    notifListener.current = Notifications.addNotificationReceivedListener(() => {});

    // Usuário tocou na notificação: abre a tela do assunto (agenda, pontuação, ranking, avisos...).
    // Também vale quando o app estava fechado e foi aberto pelo toque (getLastNotificationResponseAsync).
    let ultimaTratada = '';
    const abrirDaNotificacao = (response: Notifications.NotificationResponse) => {
      const id = response.notification.request.identifier;
      if (id && id === ultimaTratada) return;
      ultimaTratada = id;
      const rota = rotaDaNotificacao(response.notification.request.content.data as Record<string, unknown>);
      // Pequena espera: com o app abrindo do zero, o roteador ainda está se montando.
      if (rota) setTimeout(() => { try { router.push(rota as any); } catch { /* sem rota: fica onde está */ } }, 500);
    };
    responseListener.current = Notifications.addNotificationResponseReceivedListener(abrirDaNotificacao);
    Notifications.getLastNotificationResponseAsync().then((r) => { if (r) abrirDaNotificacao(r); }).catch(() => {});

    return () => {
      notifListener.current?.remove();
      responseListener.current?.remove();
    };
  }, []);

  // Se o app estiver aberto quando a diretoria enviar um aviso, mostra uma
  // notificação local imediatamente. Quando estiver fechado/background, quem
  // entrega é o push remoto via Expo.
  useEffect(() => {
    if (Platform.OS === 'web' || !usuario?.id) return;
    const clubeId = clubeAvisosId ?? getClubeAtivoId();
    const canal = supabase
      .channel(`mensagens-clube-${clubeId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'mensagens_clube',
          filter: `clube_id=eq.${clubeId}`,
        },
        (payload) => {
          const nova = payload.new as { titulo?: string; corpo?: string };
          Notifications.scheduleNotificationAsync({
            content: {
              title: `📢 ${nova.titulo ?? 'Novo aviso'}`,
              body: nova.corpo ?? 'A diretoria enviou um novo aviso.',
              data: { tela: 'mensagens' },
              sound: 'default',
            },
            trigger: null,
          }).catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'alertas_usuarios',
          filter: `usuario_id=eq.${usuario.id}`,
        },
        (payload) => {
          const alerta = payload.new as { titulo?: string; corpo?: string; rota?: string };
          Notifications.scheduleNotificationAsync({
            content: {
              title: alerta.titulo ?? 'Novo alerta',
              body: alerta.corpo ?? 'Há uma nova pendência para a diretoria.',
              data: { tela: 'rota', rota: alerta.rota ?? '/mensagens' },
              sound: 'default',
            },
            trigger: null,
          }).catch(() => {});
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [usuario?.id, clubeAvisosId]);

  if (!pronto) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardViewportGuard />
        <AtualizacaoObrigatoria />
        {/*
          No navegador desktop, sem isso o app (feito pra tela de celular)
          esticava cada tela até a largura inteira da janela: cabeçalhos e
          textos ficavam minúsculos dentro de um espaço enorme, com montes de
          vazio nas laterais. O limite aqui é bem mais largo que uma tela de
          celular (não é uma "moldura" de app mobile) — só evita que o
          conteúdo estique além do que faz sentido num monitor ultrawide. Em
          telas estreitas (celular/PWA) o maxWidth não faz diferença nenhuma —
          a janela já é mais estreita que o limite, então o visual de celular
          continua idêntico.
        */}
        <View style={Platform.OS === 'web' ? [styles.webBackdrop, { backgroundColor: coresTema.fundo }] : styles.telaCheia}>
          <View style={Platform.OS === 'web' ? [styles.webFrame, caminho === '/' && styles.webInicio, { backgroundColor: coresTema.fundo }] : styles.telaCheia}>
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="auth/login" />
              <Stack.Screen name="auth/recuperar-senha" />
              <Stack.Screen name="auth/mfa" />
              <Stack.Screen name="auth/consent" />
              <Stack.Screen name="auth/contexto" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="convite/[token]" />
              <Stack.Screen name="classe-biblica/index" />
              <Stack.Screen name="classe-biblica/[slug]" />
              <Stack.Screen name="classes/index" />
              <Stack.Screen name="classes/enviar" />
              <Stack.Screen name="admin/aprovacoes" />
              <Stack.Screen name="classes/[dbvId]" />
            </Stack>

            <LogoClube />

            {/* SOBREPOSIÇÃO, nunca substituição: trocar a navegação por esta tela
                desmontava a pilha e jogava o usuário de volta no login ao terminar. */}
            {cargaInicial && (
              <View style={estilosCarga.tela}>
                <Text style={estilosCarga.titulo}>Aguarde, sincronizando informações</Text>
                <Text style={estilosCarga.sub}>
                  Baixando os dados do clube. Isso acontece só nesta primeira vez.
                </Text>
                <View style={estilosCarga.barraFundo}>
                  <Animated.View
                    style={[
                      estilosCarga.barraPreenchida,
                      { width: progressoBarra.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }) },
                    ]}
                  />
                </View>
                <Text style={estilosCarga.etapa}>{cargaInicial.rotulo}</Text>
              </View>
            )}

            <AvisoModal />
          </View>
        </View>
        <StatusBar style="auto" />
      </GestureHandlerRootView>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  telaCheia: { flex: 1 },
  webBackdrop: { flex: 1, alignItems: 'center', backgroundColor: '#f5f3fb' },
  webFrame: { flex: 1, width: '100%', maxWidth: 1200, backgroundColor: '#f5f3fb' },
  webInicio: { maxWidth: '100%' },
});
