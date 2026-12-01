# Plano: carga individual e performance do saldo

> Implementação autônoma na branch `codex/etapa2-banco1-online`. A migration será criada, mas não aplicada em produção.

## Tarefas

- [ ] Atualizar o contrato de carga horária, domínio e fixtures para minutos por dia útil.
- [ ] Adicionar testes para seleção por dia da semana, histórico, ausência de carga e extra em sábado/domingo/feriado.
- [ ] Implementar serviço Supabase de cargas e gestão por supervisor/diretoria.
- [ ] Adicionar a tela de cargas na área do supervisor.
- [ ] Criar migration idempotente com RLS moderna, integridade de versões e RPC agregada.
- [ ] Refatorar dashboard, histórico e resumo diário corporativos para buscar cargas reais e limitar o mês.
- [ ] Ajustar validações para não bloquear sábado, domingo ou feriado.
- [ ] Medir o caminho antigo e o novo, executar testes/typecheck/build e publicar preview.
