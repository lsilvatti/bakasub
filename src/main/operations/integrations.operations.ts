import { z } from 'zod'
import { integrationIdSchema, integrationSetInputSchema } from '../integrations/integration-schema'
import type { IntegrationsService } from '../integrations/integrations.service'
import { defineOperation, type AnyOperation } from './operation'

const idInput = z.object({ id: integrationIdSchema }).strict()

export function integrationOperations(deps: { integrations: IntegrationsService }): AnyOperation[] {
  return [
    defineOperation('integrations:list', {
      handle: () => deps.integrations.list()
    }),
    defineOperation('integrations:get', {
      input: idInput,
      handle: ({ id }) => deps.integrations.get(id)
    }),
    defineOperation('integrations:set', {
      input: integrationSetInputSchema,
      handle: (input) => deps.integrations.set(input)
    }),
    defineOperation('integrations:clear-key', {
      input: idInput,
      handle: ({ id }) => deps.integrations.clearKey(id)
    })
  ]
}
