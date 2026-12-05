# OZAMA-PAY — instructions pour Claude Code

## Règles absolues

- RÈGLE PROD : aucune session ne pousse, ne merge, ne rebase ni ne cherry-pick sur main (prod) sans que Greffin ait écrit explicitement un message commençant par "OK PROD" dans CETTE session. Staging (feat/staging-safety) d'abord, toujours. Avant tout push sur main : git fetch, vérifier que main n'a pas bougé, lister exactement les commits qui partent. Une migration sur main = appliquée en base de prod au build Render : la signaler clairement avant le OK.
