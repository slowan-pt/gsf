import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import type { Permissao } from './permissoes';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { supabase } from './supabase';

/**
 * Menus da Início que o admin do clube pode esconder de cada tipo de perfil
 * (clubes.menus_ocultos). Esconder só tira o atalho da tela — as permissões
 * continuam sendo as de Modelos → Permissões.
 */
export interface ShortcutDef {
  id: string;
  icon: string;
  label: string;
  route: string;
  acesso?: 'pontuacao' | 'unidades' | 'membros' | 'relatorios' | 'mensagens' | 'admin_clube' | 'admin_ti' | 'perfis_externos' | 'patrimonio';
}

export const MENUS_CONFIGURAVEIS: ShortcutDef[] = [
  { id: 'ranking',    icon: 'trophy',              label: 'Ranking',   route: '/(tabs)/ranking' },
  { id: 'membros',    icon: 'people',              label: 'Membros',   route: '/(tabs)/membros' },
  { id: 'agenda',     icon: 'calendar',            label: 'Agenda',    route: '/(tabs)/calendario' },
  { id: 'pontuacao',  icon: 'checkmark-circle',    label: 'Pontuação', route: '/(tabs)/pontuacao', acesso: 'pontuacao' },
  { id: 'unidades',   icon: 'flag',                label: 'Unidades',  route: '/(tabs)/unidades', acesso: 'unidades' },
  { id: 'importar',   icon: 'cloud-upload-outline', label: 'Importar', route: '/importar', acesso: 'membros' },
  { id: 'relatorios', icon: 'bar-chart',           label: 'Relatórios', route: '/relatorios', acesso: 'relatorios' },
  { id: 'preCadastros', icon: 'person-add',         label: 'Pré-cadastros', route: '/admin/pre-cadastros', acesso: 'membros' },
  { id: 'aparencia',  icon: 'color-palette',       label: 'Aparência', route: '/admin/aparencia' },
  { id: 'modelos',    icon: 'options',             label: 'Modelos',   route: '/admin/modelos', acesso: 'admin_clube' },
  { id: 'clubes',     icon: 'business',            label: 'Clubes',    route: '/admin/clubes', acesso: 'admin_ti' },
  { id: 'classificacao', icon: 'star-outline',     label: 'Classificação', route: '/admin/classificacao', acesso: 'admin_clube' },
  { id: 'rankingClubes', icon: 'ribbon',           label: 'Ranking do Campo', route: '/admin/ranking-clubes', acesso: 'admin_clube' },
  { id: 'auditoria',  icon: 'shield-checkmark',    label: 'Auditoria', route: '/admin/auditoria', acesso: 'admin_clube' },
  { id: 'lgpd',       icon: 'document-text',       label: 'LGPD',      route: '/admin/lgpd', acesso: 'admin_clube' },
  { id: 'patrimonio', icon: 'cube',                label: 'Patrimônio', route: '/patrimonio', acesso: 'patrimonio' },
  { id: 'avisos',     icon: 'notifications',       label: 'Avisos',    route: '/mensagens' },
  { id: 'mensagens',  icon: 'megaphone',           label: 'Mensagens', route: '/admin/mensagens', acesso: 'mensagens' },
  { id: 'atividades',     icon: 'clipboard',           label: 'Atividades',    route: '/(tabs)/atividades' },
  { id: 'classeBiblica', icon: 'book',               label: 'Classe Bíblica', route: '/classe-biblica' },
  { id: 'anoBiblico',    icon: 'book-outline',       label: 'Ano Bíblico', route: '/ano-biblico' },
  { id: 'classes',       icon: 'ribbon',             label: 'Classes',       route: '/classes' },
  { id: 'especialidades', icon: 'medal',             label: 'Especialidades', route: '/especialidades' },
  { id: 'perfisExternos', icon: 'shield-checkmark',  label: 'Perfis externos', route: '/admin/perfis-externos', acesso: 'perfis_externos' },
  { id: 'aprovacoes',    icon: 'checkmark-done-circle', label: 'Aprovações', route: '/admin/aprovacoes' },
  { id: 'perfil',        icon: 'person-circle',      label: 'Perfil',        route: '/perfil' },
];

export type MenusOcultos = Record<string, string[]>;

export function menuFixo(menu: ShortcutDef, perfil: string | null) {
  return menu.id === 'perfil' || perfil === 'admin_ti' || (menu.id === 'modelos' && perfil === 'admin_clube');
}

export function menuPermitido(menu: ShortcutDef, perfil: string | null, pode: ReadonlySet<Permissao>) {
  if (!perfil) return false;
  if (perfil === 'admin_ti' || menu.id === 'perfil') return true;
  if (perfil === 'usuario_regional') return ['classes', 'aprovacoes'].includes(menu.id);
  if (perfil === 'usuario_associacao') return menu.id === 'perfisExternos';
  if (menu.id === 'aprovacoes') return ['admin_clube', 'usuario_secretaria'].includes(perfil);
  if (!menu.acesso) return true;
  if (['usuario_desbravador', 'usuario_aventureiro', 'usuario_pais', 'responsavel'].includes(perfil)) return false;
  switch (menu.acesso) {
    case 'admin_ti':
    case 'perfis_externos': return false;
    case 'admin_clube':
      if (perfil !== 'admin_clube') return false;
      if (menu.id === 'auditoria') return pode.has('admin_clube.auditoria');
      if (menu.id === 'lgpd') return pode.has('admin_clube.lgpd') || pode.has('gerenciar_acessos.logins');
      if (menu.id === 'classificacao' || menu.id === 'rankingClubes') return pode.has('ver_relatorios');
      return true;
    case 'pontuacao': return pode.has('gerenciar_pontuacao.lancar') || pode.has('gerenciar_pontuacao.extras');
    case 'unidades': return pode.has('gerenciar_unidades');
    case 'membros': return menu.id === 'importar'
      ? pode.has('gerenciar_membros') && (pode.has('gerenciar_membros.importar')
        || (pode.has('gerenciar_agenda.criar') && pode.has('gerenciar_agenda.excluir')))
      : pode.has('gerenciar_membros.cadastrar') || pode.has('admin_clube.pre_cadastros');
    case 'relatorios': return pode.has('ver_relatorios');
    case 'mensagens': return pode.has('enviar_mensagens.enviar');
    case 'patrimonio': return pode.has('gerenciar_patrimonio.ver');
  }
}

export function menuVisivel(menu: ShortcutDef, perfil: string | null, permissoes: ReadonlySet<Permissao>, ocultos: MenusOcultos) {
  const perfilDosMenus = perfil === 'responsavel' ? 'usuario_pais' : perfil;
  return menuPermitido(menu, perfil, permissoes)
    && (menuFixo(menu, perfil) || !(perfilDosMenus && ocultos[perfilDosMenus]?.includes(menu.id)));
}

const CHAVE_CACHE = 'menus_ocultos_v1';

export function normalizarMenusOcultos(bruto: unknown): MenusOcultos {
  const resultado: MenusOcultos = {};
  if (!bruto || typeof bruto !== 'object') return resultado;
  for (const [perfil, lista] of Object.entries(bruto as Record<string, unknown>)) {
    if (Array.isArray(lista)) resultado[perfil] = lista.filter((x): x is string => typeof x === 'string');
  }
  if (resultado.responsavel) {
    resultado.usuario_pais = [...new Set([...(resultado.usuario_pais ?? []), ...resultado.responsavel])];
    delete resultado.responsavel;
  }
  return resultado;
}

interface MenusState {
  porClube: Record<number, MenusOcultos>;
  definir: (clubeId: number, ocultos: MenusOcultos) => void;
}

export const useMenusOcultosStore = create<MenusState>((set) => ({
  porClube: {},
  definir: (clubeId, ocultos) => set((s) => ({ porClube: { ...s.porClube, [clubeId]: ocultos } })),
}));

/** Lê do banco (com cópia no aparelho para funcionar sem rede). Tolera a coluna ainda não existir. */
export async function carregarMenusOcultos(clubeId: number | null | undefined): Promise<MenusOcultos> {
  if (!clubeId) return {};
  const chave = `${CHAVE_CACHE}_${clubeId}`;
  const antes = useMenusOcultosStore.getState().porClube[clubeId];
  try {
    const { data, error } = await supabase.from('clubes').select('menus_ocultos').eq('id', clubeId).maybeSingle();
    if (error || !data) throw error ?? new Error('Configuração do clube indisponível.');
    const ocultos = normalizarMenusOcultos((data as any)?.menus_ocultos);
    const atual = useMenusOcultosStore.getState().porClube[clubeId];
    if (atual && atual !== antes) return atual;
    useMenusOcultosStore.getState().definir(clubeId, ocultos);
    await AsyncStorage.setItem(chave, JSON.stringify(ocultos)).catch(() => {});
    return ocultos;
  } catch {
    try {
      const bruto = await AsyncStorage.getItem(chave);
      const atual = useMenusOcultosStore.getState().porClube[clubeId];
      if (atual) return atual;
      const ocultos = bruto ? normalizarMenusOcultos(JSON.parse(bruto)) : {};
      useMenusOcultosStore.getState().definir(clubeId, ocultos);
      return ocultos;
    } catch {
      return {};
    }
  }
}

export async function salvarMenusOcultos(clubeId: number, ocultos: MenusOcultos): Promise<void> {
  const paraGravar = ocultos.usuario_pais ? { ...ocultos, responsavel: ocultos.usuario_pais } : ocultos;
  const { data, error } = await supabase.from('clubes').update({ menus_ocultos: paraGravar }).eq('id', clubeId).select('id').single();
  if (error) throw error;
  if (!data) throw new Error('O banco não confirmou a configuração dos menus.');
  await AsyncStorage.setItem(`${CHAVE_CACHE}_${clubeId}`, JSON.stringify(ocultos)).catch(() => {});
  useMenusOcultosStore.getState().definir(clubeId, ocultos);
}

/** Recarrega os menus ocultos sempre que o clube ativo muda. */
export function useCarregarMenusOcultos(clubeId: number | null | undefined) {
  useFocusEffect(useCallback(() => { void carregarMenusOcultos(clubeId); }, [clubeId]));
}

const SEM_MENUS_OCULTOS: MenusOcultos = {};
export function useMenusOcultosDoClube(clubeId?: number | null) {
  return useMenusOcultosStore((s) => (clubeId ? s.porClube[clubeId] : null) ?? SEM_MENUS_OCULTOS);
}
