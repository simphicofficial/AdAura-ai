# Logs from the VMs, a few cheap alerts and the monthly budget.

# VM logs: infra/azure/vm/ship-logs.sh posts each minute's container log lines to this rule
# through the Logs Ingestion API, authenticated by the VM's managed identity. It replaces an
# agent (the Azure Monitor Agent needs 100+ MB of a 1 GiB VM).
resource "azapi_resource" "vm_table" {
  type      = "Microsoft.OperationalInsights/workspaces/tables@2022-10-01"
  name      = "AdauraVm_CL"
  parent_id = azurerm_log_analytics_workspace.main.id
  body = {
    properties = {
      retentionInDays = 30
      schema = {
        name = "AdauraVm_CL"
        columns = [
          { name = "TimeGenerated", type = "datetime" },
          { name = "Computer", type = "string" },
          { name = "Service", type = "string" },
          { name = "RawData", type = "string" },
        ]
      }
    }
  }
}

resource "azurerm_monitor_data_collection_endpoint" "vm" {
  name                = "dce-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_monitor_data_collection_rule" "vm" {
  name                        = "dcr-${local.name}-vm"
  resource_group_name         = azurerm_resource_group.main.name
  location                    = azurerm_resource_group.main.location
  data_collection_endpoint_id = azurerm_monitor_data_collection_endpoint.vm.id
  tags                        = local.tags

  stream_declaration {
    stream_name = "Custom-AdauraVm_CL"
    column {
      name = "TimeGenerated"
      type = "datetime"
    }
    column {
      name = "Computer"
      type = "string"
    }
    column {
      name = "Service"
      type = "string"
    }
    column {
      name = "RawData"
      type = "string"
    }
  }

  destinations {
    log_analytics {
      name                  = "workspace"
      workspace_resource_id = azurerm_log_analytics_workspace.main.id
    }
  }

  data_flow {
    streams       = ["Custom-AdauraVm_CL"]
    destinations  = ["workspace"]
    output_stream = "Custom-AdauraVm_CL"
    transform_kql = "source"
  }

  depends_on = [azapi_resource.vm_table]
}

resource "azurerm_role_assignment" "vm_logs" {
  for_each             = toset(["queue", "media"])
  scope                = azurerm_monitor_data_collection_rule.vm.id
  role_definition_name = "Monitoring Metrics Publisher"
  principal_id         = azurerm_user_assigned_identity.runtime[each.key].principal_id
}

resource "azurerm_monitor_action_group" "owner" {
  name                = "ag-${local.name}-owner"
  resource_group_name = azurerm_resource_group.main.name
  short_name          = "adaura"
  tags                = local.tags
  email_receiver {
    name          = "owner"
    email_address = var.owner_email
  }
}

locals {
  # Log alerts at 15-minute frequency (the cheapest); each fires when its query returns rows.
  alerts = {
    "scheduler-silent" = {
      description = "No scheduler heartbeat for 15 minutes: the relay and every sweep have stopped."
      query       = <<-KQL
        print beats = toscalar(AdauraVm_CL
          | where TimeGenerated > ago(15m) and RawData has "scheduler heartbeat" | count)
        | where beats == 0
      KQL
    }
    "queue-not-draining" = {
      description = "Work is not moving: a pool had messages waiting on three or more heartbeats in a row, or the scheduler failed three or more times in 15 minutes to hand out work or to run one of its sweeps."
      query       = <<-KQL
        AdauraVm_CL
        | where TimeGenerated > ago(15m) and RawData has "scheduler heartbeat"
        | extend queues = parse_json(RawData).queues
        | mv-expand pool = bag_keys(queues) to typeof(string)
        | extend waiting = toint(queues[pool].waiting)
        | summarize beats = count(), waitingBeats = countif(waiting > 0) by pool
        | where beats >= 3 and waitingBeats == beats
        | project pool, failures = waitingBeats
        | union (AdauraVm_CL
          | where TimeGenerated > ago(15m) and Service == "scheduler"
          | where RawData has_any ("relay pass failed", "tick_failed")
          | summarize failures = count() by pool = Service
          | where failures >= 3)
      KQL
    }
    "vm-memory" = {
      description = "A VM had under 15% memory available on three or more minutes."
      query       = <<-KQL
        AdauraVm_CL
        | where TimeGenerated > ago(15m) and Service == "vm"
        | extend used = toint(parse_json(RawData).mem_used_pct)
        | summarize high = countif(used > 85) by Computer
        | where high >= 3
      KQL
    }
    "billing-inbox" = {
      description = "A Paddle event ended failed, unmatched or conflict: a payment may not have reached its business. Run api/scripts/billing_health.sql. Or an email could not be sent (email_failed, email_misconfigured), or a piece of work was given up for good (work_lost): see DEPLOYMENT.md, Alerts."
      query       = <<-KQL
        AdauraVm_CL
        | where TimeGenerated > ago(30m) and Service in ("batch", "scheduler", "interactive", "publish")
        | where RawData has_any ("paddle_event_failed", "paddle_event_unmatched", "paddle_event_conflict", "email_failed", "email_misconfigured", "work_lost")
      KQL
    }
    "api-errors" = {
      description = "The API failed on three or more requests within 15 minutes. Read the request lines with status 500 and above in the API's log."
      query       = <<-KQL
        ContainerAppConsoleLogs_CL
        | where TimeGenerated > ago(15m) and Log_s has "http_request"
        | where toint(parse_json(Log_s).status) >= 500
        | summarize failures = count()
        | where failures >= 3
      KQL
    }
    "supabase-storage" = {
      description = "Supabase file storage is above 70% of the free 1 GB."
      query       = <<-KQL
        AdauraVm_CL
        | where TimeGenerated > ago(1d) and RawData has "supabase usage"
        | extend bytes = tolong(parse_json(RawData).storage_bytes)
        | where bytes > 700000000
      KQL
    }
  }
}

resource "azurerm_monitor_scheduled_query_rules_alert_v2" "alert" {
  for_each             = local.alerts
  name                 = "alert-${local.name}-${each.key}"
  resource_group_name  = azurerm_resource_group.main.name
  location             = azurerm_resource_group.main.location
  description          = each.value.description
  severity             = 2
  scopes               = [azurerm_log_analytics_workspace.main.id]
  evaluation_frequency = each.key == "supabase-storage" ? "PT1H" : "PT15M"
  # Off until the API exists (second apply of the first setup): before the first release there
  # is no heartbeat. Stateful: one email when it fires and one when it resolves.
  enabled                 = var.api_image != ""
  auto_mitigation_enabled = true
  # billing-inbox looks for a line that is logged once: its window overlaps the last check, so
  # one that reaches Azure a few seconds late is still seen.
  window_duration = lookup({ "supabase-storage" = "P1D", "billing-inbox" = "PT30M" }, each.key, "PT15M")
  tags            = local.tags

  criteria {
    query                   = each.value.query
    time_aggregation_method = "Count"
    operator                = "GreaterThan"
    threshold               = 0
  }

  action {
    action_groups = [azurerm_monitor_action_group.owner.id]
  }

  depends_on = [azapi_resource.vm_table]
}

# The student credit is $100 for 12 months; at about $8 a month it lasts the year.
resource "azurerm_consumption_budget_subscription" "monthly" {
  name            = "budget-${local.name}"
  subscription_id = "/subscriptions/${var.subscription_id}"
  amount          = var.monthly_budget
  time_grain      = "Monthly"

  time_period {
    start_date = var.budget_start
  }

  notification {
    enabled        = true
    threshold      = 50
    operator       = "GreaterThan"
    threshold_type = "Actual"
    contact_emails = [var.owner_email]
  }

  notification {
    enabled        = true
    threshold      = 100
    operator       = "GreaterThan"
    threshold_type = "Actual"
    contact_emails = [var.owner_email]
  }

  lifecycle {
    ignore_changes = [time_period]
  }
}
