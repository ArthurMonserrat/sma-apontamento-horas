import { describe, expect, it } from 'vitest'
import { normalizeExternalProjects } from '../../supabase/functions/sync-banco1-projects/catalog'
import { safeFetchError, sourceHttpError } from '../../supabase/functions/sync-banco1-projects/syncErrors'

describe('importação dos códigos de projeto', () => {
  it('preserva código e título reduzido sem importar o cliente', () => {
    expect(normalizeExternalProjects([
      { pro_st_apelido: ' OBRA-2 ', pro_st_descricao: ' Teste ', cliente: 'Sigiloso' },
      { pro_st_apelido: 'OBRA-1' },
      { pro_st_apelido: 'OBRA-2', pro_st_descricao: 'Outro título' },
    ])).toEqual([
      { code: 'OBRA-1', title: null },
      { code: 'OBRA-2', title: 'Teste' },
    ])
  })
  it('recusa catálogo vazio ou códigos inválidos para não substituir dados válidos', () => {
    expect(() => normalizeExternalProjects([])).toThrow()
    expect(() => normalizeExternalProjects([{ pro_st_apelido: null }])).toThrow()
    expect(() => normalizeExternalProjects([{ pro_st_apelido: 'x'.repeat(81) }])).toThrow()
    expect(() => normalizeExternalProjects([{ pro_st_apelido: 'OK', pro_st_descricao: 'x'.repeat(161) }])).toThrow()
  })

  it('registra a causa da falha HTTP da fonte sem incluir credenciais ou URL', () => {
    expect(sourceHttpError(401)).toContain('credencial (HTTP 401)')
    expect(sourceHttpError(403)).toContain('negou acesso')
    expect(sourceHttpError(503)).toContain('servidor (HTTP 503)')
    expect(sourceHttpError(401)).not.toMatch(/https?:\/\/|Bearer|secret/i)
  })

  it('classifica timeout e falha de conexão sem registrar mensagem potencialmente sensível', () => {
    expect(safeFetchError({ name: 'TimeoutError', message: 'sensitive URL' }, 'fonte')).toContain('tempo limite')
    expect(safeFetchError({ name: 'TypeError', message: 'sensitive URL' }, 'fonte')).toContain('DNS ou TLS')
    expect(safeFetchError({ name: 'TypeError', message: 'sensitive URL' }, 'fonte')).not.toContain('sensitive URL')
  })
})
