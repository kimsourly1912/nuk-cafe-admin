import { defineServerAuth } from '@nuxtjs/better-auth/config'
import type { Db } from '#server/utils/batch'
// Not the feature's index: the module loads this file at build time to generate the auth schema,
// before 'hub:db:schema' exists, so it must not pull in the identity repository.
import { identityAuthOptions } from '#server/features/identity/identity.auth'

export default defineServerAuth(({ runtimeConfig, db }) => identityAuthOptions({
  // NuxtHub's database, the one Better Auth itself uses.
  db: db as Db,
  // As the module reads it for Better Auth itself.
  secret: (runtimeConfig.betterAuthSecret as string | undefined) || process.env.BETTER_AUTH_SECRET,
  siteUrl: (runtimeConfig.public as { siteUrl?: string } | undefined)?.siteUrl || undefined,
  google: {
    ...(runtimeConfig.googleAuth as { clientId: string, clientSecret: string }),
    enabled: (runtimeConfig.public.googleAuth as { enabled: boolean }).enabled,
  },
  humanCheck: runtimeConfig.humanCheck as { enabled: boolean, secret: string },
}))
