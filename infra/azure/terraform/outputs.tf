# Values the GitHub `mvp` environment needs as variables (none of them is a secret).
output "github_variables" {
  value = {
    AZURE_CLIENT_ID       = azurerm_user_assigned_identity.deployer.client_id
    AZURE_TENANT_ID       = data.azurerm_client_config.current.tenant_id
    AZURE_SUBSCRIPTION_ID = var.subscription_id
    AZURE_RESOURCE_GROUP  = azurerm_resource_group.main.name
    AZURE_REGISTRY        = azurerm_container_registry.main.login_server
    AZURE_API_APP         = var.api_image == "" ? "" : azurerm_container_app.api[0].name
    AZURE_QUEUE_VM        = azurerm_linux_virtual_machine.vm["queue"].name
    AZURE_MEDIA_VM        = azurerm_linux_virtual_machine.vm["media"].name
  }
}

output "api_url" {
  value = var.api_image == "" ? "" : "https://${azurerm_container_app.api[0].ingress[0].fqdn}"
}

output "key_vault_name" {
  value = azurerm_key_vault.main.name
}
