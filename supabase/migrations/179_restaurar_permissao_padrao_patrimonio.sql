BEGIN;

-- A matriz inicial da 127 antecede a criação do Patrimônio. As linhas
-- padrão já existentes faziam a 154 interpretar esses perfis como editados.
-- Perfis personalizados pela administração conservam suas escolhas.
INSERT INTO public.perfil_permissoes (perfil, permissao)
SELECT f.perfil, 'gerenciar_patrimonio'
FROM (VALUES ('admin_clube'), ('usuario_diretoria')) AS f(perfil)
WHERE NOT EXISTS (
  SELECT 1 FROM public.perfil_permissoes p WHERE p.perfil = f.perfil
    AND (p.permissao = '_personalizado' OR position('#sub' in p.permissao) > 0)
)
ON CONFLICT DO NOTHING;

COMMIT;
