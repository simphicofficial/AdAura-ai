# Key Vault holds every secret value. Terraform creates each secret with a placeholder and
# never reads it back; the owner sets the real values with `az keyvault secret set`
# (DEPLOYMENT.md), so no secret value is ever in git or in Terraform state.

resource "azurerm_key_vault" "main" {
  name                       = "kv-adaura-${var.environment}-${local.suffix}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = false
  soft_delete_retention_days = 7
  tags                       = local.tags
}

# The person running Terraform creates the placeholders and later sets the values.
resource "azurerm_role_assignment" "operator_secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

locals {
  # Which runtime may read which secret (least privilege, one secret per value).
  secret_readers = {
    "database-url"         = ["api"]
    "clerk-jwt-key"        = ["api"]
    "clerk-secret-key"     = ["api"]
    "clerk-webhook-secret" = ["api"]
    "worker-database-url"  = ["queue", "media"]
    "gemini-api-key"       = ["queue", "media"]
    # Cloudflare pictures (D58), only for the MVP test site. Remove both lines, and the two names
    # in vms.tf, when the launch models are chosen.
    "cloudflare-account-id" = ["queue", "media"]
    "cloudflare-api-token"  = ["queue", "media"]
    "redis-url"             = ["api", "queue", "media"]
    "supabase-secret-key"   = ["api", "queue", "media"]
    "redis-password"        = ["queue"]
    "backup-database-url"   = ["queue"]
    # Paddle sandbox (D52): the API creates checkouts and portal links; the queue VM's batch
    # worker and scheduler read subscriptions back. The webhook secret is the API's only.
    "paddle-api-key"        = ["api", "queue"]
    "paddle-webhook-secret" = ["api"]
    # Resend (D53, D56): only the queue VM sends; the API only checks delivery reports.
    "resend-api-key"        = ["queue"]
    "resend-webhook-secret" = ["api"]
  }
  secret_grants = merge([
    for secret, readers in local.secret_readers : {
      for reader in readers : "${secret}/${reader}" => { secret = secret, reader = reader }
    }
  ]...)
}

resource "azurerm_key_vault_secret" "value" {
  for_each     = local.secret_readers
  name         = each.key
  value        = "unset"
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.operator_secrets]
  lifecycle {
    ignore_changes = [value, tags]
  }
}

resource "azurerm_role_assignment" "secret_reader" {
  for_each             = local.secret_grants
  scope                = azurerm_key_vault_secret.value[each.value.secret].resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.runtime[each.value.reader].principal_id
}
