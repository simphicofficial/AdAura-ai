# Core of the AdAura MVP on Azure for Students (D45, docs/agent/deploy/AZURE-STUDENT-PLAN.md).

data "azurerm_client_config" "current" {}

locals {
  name = "adaura-${var.environment}"
  # Globally unique names (registry, vault, storage) get a short stable suffix.
  suffix = substr(sha1("${var.subscription_id}/${local.name}"), 0, 6)
  tags = {
    env       = var.environment
    app       = "adaura"
    owner     = var.owner_email
    component = "backend"
  }
  queue_ip = "10.20.1.10"
  media_ip = "10.20.1.11"
  # Redis listens on VM-A's fixed private address; the password comes from Key Vault.
  redis_host = local.queue_ip
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${local.name}"
  location = var.location
  tags     = local.tags
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  # The first 5 GB a month are free; the cap keeps a log storm from using the credit.
  daily_quota_gb = 0.15
  tags           = local.tags
}

resource "azurerm_container_registry" "main" {
  name                = "cradaura${var.environment}${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "Standard"
  admin_enabled       = false
  tags                = local.tags
}

# One identity per runtime: a compromised process reaches only its own secrets.
resource "azurerm_user_assigned_identity" "runtime" {
  for_each            = toset(["api", "queue", "media"])
  name                = "id-${local.name}-${each.key}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "acr_pull" {
  for_each             = azurerm_user_assigned_identity.runtime
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = each.value.principal_id
}
