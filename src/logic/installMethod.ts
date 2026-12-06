/**
 * How Kinopeer was installed, for the usage heartbeat (#648). The server can't tell its platform by
 * itself (SPEC's decision log, 2026-11-28), so each package says it in `KINOPEER_INSTALL`, and the
 * WebUI build, which has no server, reports `webui` by itself.
 *
 * - `docker`: `KINOPEER_INSTALL` unset or empty, the image run on its own (CasaOS among them).
 * - `compose`, `umbrel`, `truenas`, `unraid`: what each package sets.
 * - `webui`: the Alternative WebUI build, never from the variable.
 * - `other`: a value none of the above, so a typo or anything else typed there is never sent as it is.
 */
export const INSTALL_METHODS = ['docker', 'compose', 'umbrel', 'truenas', 'unraid', 'webui', 'other'] as const

export type InstallMethod = (typeof INSTALL_METHODS)[number]

/** The values a package may set in `KINOPEER_INSTALL`. */
export const PACKAGE_INSTALL_METHODS = ['compose', 'umbrel', 'truenas', 'unraid'] as const satisfies readonly InstallMethod[]

/** The install method a server reports for its `KINOPEER_INSTALL`, surrounding spaces ignored. */
export function installMethod(variable: string | undefined): InstallMethod {
  const value = variable?.trim() ?? ''
  if (!value) return 'docker'
  return (PACKAGE_INSTALL_METHODS as readonly string[]).includes(value) ? (value as InstallMethod) : 'other'
}
