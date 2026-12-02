# Backup operacional do Banco 1

O backup é uma rede de segurança antes de migrations e deve ser guardado fora do repositório. O script não imprime valores de segredos.

## Executar

Com `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` definidos no ambiente:

```powershell
node scripts/backup-banco1.mjs C:\Backups\sma-apontamento-horas
```

O script cria um arquivo JSON com timestamp dentro da pasta informada. Não passe o arquivo `.env` como argumento nem o adicione ao Git.

## Conteúdo

O backup inclui as tabelas existentes e as tabelas novas que a migration pode afetar: perfis, acessos de módulo, equipes, membros, supervisores, apontamentos, projetos, atividades, catálogo, cargas, histórico de cargo, departamentos, histórico de departamento, grupos, atividades oficiais, vínculos de equipe, pré-cadastros, feriados, solicitações de ausência e pré-aprovações.

## Restauração

Não existe restauração automática pelo script. Em caso de incidente, preserve o JSON original, pare novas alterações e faça uma restauração assistida no SQL Editor ou por script revisado. Nunca execute uma restauração em produção sem conferir chaves, contagens, relacionamentos e autorização explícita.
