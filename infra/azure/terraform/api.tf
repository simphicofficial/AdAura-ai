# The API on Azure Container Apps (Consumption profile, always-free monthly grant).

resource "azurerm_container_app_environment" "main" {
  name                       = "cae-${local.name}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  infrastructure_subnet_id   = azurerm_subnet.apps.id
  tags                       = local.tags

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

locals {
  api_secrets = {
    ADAURA_DATABASE_URL          = "database-url"
    ADAURA_REDIS_URL             = "redis-url"
    ADAURA_CLERK_JWT_KEY         = "clerk-jwt-key"
    ADAURA_CLERK_SECRET_KEY      = "clerk-secret-key"
    ADAURA_CLERK_WEBHOOK_SECRET  = "clerk-webhook-secret"
    ADAURA_SUPABASE_SECRET_KEY   = "supabase-secret-key"
    ADAURA_PADDLE_API_KEY        = "paddle-api-key"
    ADAURA_PADDLE_WEBHOOK_SECRET = "paddle-webhook-secret"
    ADAURA_RESEND_WEBHOOK_SECRET = "resend-webhook-secret"
  }
  api_settings = merge(local.ai_settings, {
    ADAURA_ENVIRONMENT              = var.environment
    ADAURA_QUEUE_PREFIX             = "adaura"
    ADAURA_SUPABASE_URL             = var.supabase_url
    ADAURA_CLERK_ISSUER             = var.clerk_issuer
    ADAURA_CLERK_AUTHORIZED_PARTIES = jsonencode(var.clerk_authorized_parties)
    ADAURA_EMAIL_PROVIDER           = var.email_provider
  })
}

# Created once an image exists: the first apply leaves api_image empty, the first pipeline run
# pushes an image, and the second apply sets api_image to it (DEPLOYMENT.md, first setup).
resource "azurerm_container_app" "api" {
  count                        = var.api_image == "" ? 0 : 1
  name                         = "ca-${local.name}-api"
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  # Multiple revisions: a new revision gets no traffic until its smoke test passes, and the
  # previous one stays ready for an instant switch back (deploy.yml).
  revision_mode         = "Multiple"
  workload_profile_name = "Consumption"
  tags                  = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.runtime["api"].id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.runtime["api"].id
  }

  dynamic "secret" {
    for_each = local.api_secrets
    content {
      name                = secret.value
      key_vault_secret_id = azurerm_key_vault_secret.value[secret.value].versionless_id
      identity            = azurerm_user_assigned_identity.runtime["api"].id
    }
  }

  ingress {
    external_enabled = true
    target_port      = 8080
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.api_min_replicas
    max_replicas = 1

    http_scale_rule {
      name                = "http"
      concurrent_requests = "40"
    }

    container {
      name = "api"
      # The pipeline owns the image after creation (ignore_changes below).
      image  = var.api_image
      cpu    = 0.5
      memory = "1Gi"

      dynamic "env" {
        for_each = { for k, v in local.api_settings : k => v if v != "" }
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.api_secrets
        content {
          name        = env.key
          secret_name = env.value
        }
      }

      # /health only: if Redis on VM-A is down, /ready fails, and that must not take every
      # replica out of rotation. /ready is checked by the external uptime monitor.
      startup_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/health"
        interval_seconds        = 3
        failure_count_threshold = 20
      }
      liveness_probe {
        transport = "HTTP"
        port      = 8080
        path      = "/health"
      }
      # One success lets visitors in. The default asks for three, 10 s apart, which held every
      # visitor about 20 s longer after the API had started (D79). It still takes 30 s of
      # failures to take the API out.
      readiness_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/health"
        interval_seconds        = 5
        success_count_threshold = 1
        failure_count_threshold = 6
      }
    }
  }

  depends_on = [azurerm_role_assignment.secret_reader, azurerm_role_assignment.acr_pull]

  lifecycle {
    ignore_changes = [
      template[0].container[0].image,
      template[0].revision_suffix,
      ingress[0].traffic_weight,
    ]
  }
}
