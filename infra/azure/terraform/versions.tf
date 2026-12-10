terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.40"
    }
    azapi = {
      source  = "Azure/azapi"
      version = "~> 2.5"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.1"
    }
  }
  # Partial configuration: values come from backend.hcl, created by
  # infra/azure/scripts/bootstrap-state.ps1 (see infra/README.md).
  backend "azurerm" {}
}

provider "azurerm" {
  subscription_id = var.subscription_id
  # Student subscriptions may not allow registering every provider; register only these.
  resource_provider_registrations = "none"
  resource_providers_to_register = [
    "Microsoft.App",
    "Microsoft.Compute",
    "Microsoft.ContainerRegistry",
    "Microsoft.Insights",
    "Microsoft.KeyVault",
    "Microsoft.ManagedIdentity",
    "Microsoft.Network",
    "Microsoft.OperationalInsights",
    "Microsoft.Storage",
    "Microsoft.Consumption",
  ]
  # The backup account allows no shared keys (backup.tf): sign in to storage with Entra ID and
  # manage it through Resource Manager only.
  storage_use_azuread = true
  features {
    storage {
      data_plane_available = false
    }
    key_vault {
      purge_soft_delete_on_destroy = false
    }
    resource_group {
      prevent_deletion_if_contains_resources = true
    }
  }
}

provider "azapi" {
  subscription_id = var.subscription_id
}
