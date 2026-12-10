# GitHub Actions deploys through OIDC as this identity: no stored Azure password. A managed
# identity also works in student tenants that block app registrations. Infrastructure
# (Terraform) is applied only from the owner's signed-in machine, never from CI.

resource "azurerm_user_assigned_identity" "deployer" {
  name                = "id-${local.name}-deployer"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_federated_identity_credential" "github" {
  name                      = "github-${var.environment}"
  user_assigned_identity_id = azurerm_user_assigned_identity.deployer.id
  audience                  = ["api://AzureADTokenExchange"]
  issuer                    = "https://token.actions.githubusercontent.com"
  # Only jobs that run in the approval-gated GitHub Environment may sign in.
  subject = "repo:${var.github_repository}:environment:${var.environment}"
}

locals {
  deployer_roles = merge(
    {
      # Read-only: lets the CLI find the registry, app and VMs by name.
      read    = { scope = azurerm_resource_group.main.id, role = "Reader" }
      push    = { scope = azurerm_container_registry.main.id, role = "AcrPush" }
      cleanup = { scope = azurerm_container_registry.main.id, role = "AcrDelete" }
    },
    { for k, vm in azurerm_linux_virtual_machine.vm :
    "vm-${k}" => { scope = vm.id, role = "Virtual Machine Contributor" } },
    var.api_image == "" ? {} : {
      api = { scope = azurerm_container_app.api[0].id, role = "Contributor" }
    },
  )
}

resource "azurerm_role_assignment" "deployer" {
  for_each             = local.deployer_roles
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = azurerm_user_assigned_identity.deployer.principal_id
}
