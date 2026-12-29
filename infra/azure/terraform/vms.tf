# Two free B-series VMs (750 h a month per size for 12 months on Azure for Students).
# VM-A "queue": Redis, scheduler, batch worker, backups. VM-B "media": interactive worker.
# Both are built by one cloud-init template; see infra/azure/vm/.

# Azure requires an SSH key for Linux VMs. No rule lets SSH in (network.tf); administration
# uses run-command. The private key exists only in Terraform state and is never output.
resource "tls_private_key" "vm" {
  algorithm = "ED25519"
}

locals {
  vm_files = "${path.module}/../vm"
  vms = {
    queue = {
      size     = var.queue_vm_size
      ip       = local.queue_ip
      services = ["scheduler", "batch"]
      # A running VM keeps the list it was built with (custom_data is ignored after creation);
      # DEPLOYMENT.md says how to add a secret to it.
      secrets = ["worker-database-url", "redis-url", "supabase-secret-key", "gemini-api-key", "redis-password", "backup-database-url", "paddle-api-key", "resend-api-key", "cloudflare-account-id", "cloudflare-api-token"]
      # Only the scheduler and the batch worker write and send emails (D56).
      config = {
        ADAURA_EMAIL_PROVIDER       = var.email_provider
        ADAURA_EMAIL_FROM           = var.email_from
        ADAURA_WEB_URL              = var.web_url
        ADAURA_EMAIL_POSTAL_ADDRESS = var.email_postal_address
      }
    }
    media = {
      size     = var.media_vm_size
      ip       = local.media_ip
      services = ["interactive"]
      secrets  = ["worker-database-url", "redis-url", "supabase-secret-key", "gemini-api-key", "cloudflare-account-id", "cloudflare-api-token"]
      config   = {}
    }
  }
  # Which model does each AI job. The API and the workers must agree, so both read this one.
  ai_settings = merge(
    { for job, model in var.ai_models : "ADAURA_AI_${upper(job)}" => model },
    {
      ADAURA_AI_PROVIDER              = var.ai_provider
      ADAURA_GEMINI_BILLING_CONFIRMED = tostring(var.gemini_billing_confirmed)
  })
  # Settings that are not secret, shared by every worker process (ADAURA_*).
  worker_config = merge(local.ai_settings, {
    ADAURA_ENVIRONMENT               = var.environment
    ADAURA_QUEUE_PREFIX              = "adaura"
    ADAURA_SUPABASE_URL              = var.supabase_url
    ADAURA_IMAGE_CONCURRENCY         = "1"
    ADAURA_CREATIVE_SLOT_CONCURRENCY = "1"
  })
}

resource "azurerm_network_interface" "vm" {
  for_each            = local.vms
  name                = "nic-${local.name}-${each.key}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
  ip_configuration {
    name                          = "primary"
    subnet_id                     = azurerm_subnet.vms.id
    private_ip_address_allocation = "Static"
    private_ip_address            = each.value.ip
  }
}

resource "azurerm_linux_virtual_machine" "vm" {
  for_each                        = local.vms
  name                            = "vm-${local.name}-${each.key}"
  resource_group_name             = azurerm_resource_group.main.name
  location                        = azurerm_resource_group.main.location
  size                            = each.value.size
  admin_username                  = "adaura"
  disable_password_authentication = true
  network_interface_ids           = [azurerm_network_interface.vm[each.key].id]
  tags                            = merge(local.tags, { component = "worker-${each.key}" })

  admin_ssh_key {
    username   = "adaura"
    public_key = tls_private_key.vm.public_key_openssh
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.runtime[each.key].id]
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = var.os_disk_type
    disk_size_gb         = var.os_disk_size_gb
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    # Arm sizes (a "p" after the vCPU count, such as B2pts_v2) need the arm64 image.
    sku     = length(regexall("^standard_[a-z]+[0-9]+[a-z]*p", lower(each.value.size))) > 0 ? "server-arm64" : "server"
    version = "latest"
  }

  # Managed boot diagnostics: the serial log when a VM does not come up.
  boot_diagnostics {}

  custom_data = base64encode(templatefile("${local.vm_files}/cloud-init.yaml.tftpl", {
    role          = each.key
    compose       = file("${local.vm_files}/compose.${each.key}.yaml")
    redis_conf    = file("${local.vm_files}/redis.conf")
    fetch_secrets = file("${local.vm_files}/fetch-secrets.sh")
    deploy        = file("${local.vm_files}/deploy.sh")
    ship_logs     = file("${local.vm_files}/ship-logs.sh")
    backup        = file("${local.vm_files}/backup.sh")
    site = join("\n", [
      "ROLE=${each.key}",
      "CLIENT_ID=${azurerm_user_assigned_identity.runtime[each.key].client_id}",
      "VAULT=${azurerm_key_vault.main.name}",
      "SECRETS=\"${join(" ", each.value.secrets)}\"",
      "REGISTRY=${azurerm_container_registry.main.login_server}",
      "LOGS_ENDPOINT=${azurerm_monitor_data_collection_endpoint.vm.logs_ingestion_endpoint}",
      "LOGS_RULE=${azurerm_monitor_data_collection_rule.vm.immutable_id}",
      "BACKUP_ACCOUNT=${azurerm_storage_account.backup.name}",
      "SUPABASE_URL=${var.supabase_url}",
    ])
    config = join("\n", [for k, v in merge(local.worker_config, each.value.config) : "${k}=${v}" if v != ""])
  }))

  lifecycle {
    # cloud-init runs once; later changes ship through deploy.sh, not by replacing the VM.
    ignore_changes = [custom_data]
  }
}
