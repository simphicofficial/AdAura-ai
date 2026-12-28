variable "subscription_id" {
  description = "The Azure for Students subscription ID."
  type        = string
}

variable "location" {
  description = "An allowed region from the subscription's policy, next to the Supabase region (see DEPLOYMENT.md)."
  type        = string
  default     = "centralindia"
}

variable "environment" {
  description = "Deployment name; also ADAURA_ENVIRONMENT."
  type        = string
  default     = "mvp"
}

variable "owner_email" {
  description = "Receives budget and health alerts."
  type        = string
}

variable "github_repository" {
  description = "owner/name of the GitHub repository allowed to deploy through OIDC."
  type        = string
}

variable "github_ids" {
  description = <<-EOT
    GitHub's numeric owner and repository IDs, for a repository whose OIDC subject uses
    immutable IDs (repo:<owner>@<id>/<name>@<id>:..., shown by
    `gh api repos/<owner>/<name>/actions/oidc/customization/sub`). Null for the plain
    repo:<owner>/<name>:... form.
  EOT
  type = object({
    owner      = number
    repository = number
  })
  default = null
}

variable "supabase_url" {
  description = "https://<ref>.supabase.co of the MVP Supabase project."
  type        = string
}

variable "clerk_issuer" {
  description = "The Clerk instance's Frontend API URL."
  type        = string
}

variable "clerk_authorized_parties" {
  description = "Browser origins allowed to call the API with a Clerk session."
  type        = list(string)
}

variable "ai_provider" {
  description = "off or fixture (D17): what an AI job without its own entry in ai_models does."
  type        = string
  default     = "fixture"
}

variable "ai_models" {
  description = "The model of each AI job (D58), as job = \"provider:model\", for example plan = \"gemini:gemini-3.5-flash-lite\". Backup models follow it, separated by commas. The jobs and models are listed in api/adaura/domain/ai_models.py. Store the provider's key first: without it the workers refuse to start."
  type        = map(string)
  default     = {}
  validation {
    condition = length(setsubtract(keys(var.ai_models),
    ["plan", "copy", "review", "fashion_model", "fitting", "visual", "edit"])) == 0
    error_message = "ai_models names a job that does not exist."
  }
}

variable "gemini_billing_confirmed" {
  description = "true once Gemini's paid service is on. Production refuses Gemini without it (D58)."
  type        = bool
  default     = false
}

variable "email_provider" {
  description = "off or resend (D53, D56). Store resend-api-key first: with resend and no key, the queue VM's workers refuse to start."
  type        = string
  default     = "off"
  validation {
    condition     = var.email_provider == "off" || (var.email_from != "" && var.web_url != "")
    error_message = "Sending email needs email_from and web_url."
  }
}

variable "email_from" {
  description = "Sender on the domain verified in Resend, for example AdAura <notifications@updates.example.com>."
  type        = string
  default     = ""
}

variable "web_url" {
  description = "Origin of the web app that links in emails open, without a slash at the end."
  type        = string
  default     = ""
}

variable "email_postal_address" {
  description = "The company's postal address, printed in every email. Required when environment is production."
  type        = string
  default     = ""
}

variable "queue_vm_size" {
  description = "VM-A: Redis, scheduler, batch worker. Must differ from media_vm_size so both use free hours."
  type        = string
  default     = "Standard_B1s"
}

variable "media_vm_size" {
  description = "VM-B: interactive (image) worker."
  type        = string
  default     = "Standard_B2ats_v2"
}

variable "os_disk_type" {
  description = "Premium_LRS (64 GB P6) if the Free services blade lists free P6 disks, otherwise StandardSSD_LRS."
  type        = string
  default     = "Premium_LRS"
}

variable "os_disk_size_gb" {
  description = "64 for P6, 32 for a Standard SSD E4."
  type        = number
  default     = 64
}

variable "api_min_replicas" {
  description = "0 keeps the API free when idle; 1 removes cold starts at the idle rate."
  type        = number
  default     = 0
}

variable "monthly_budget" {
  description = "Monthly budget in USD; alerts at 50% and 100%."
  type        = number
  default     = 6
}

variable "budget_start" {
  description = "First day of the budget's first month (RFC 3339)."
  type        = string
  default     = "2026-12-01T00:00:00Z"
}

variable "api_image" {
  description = "Image for creating the API app (registry/adaura-api@sha256:...). Empty until the first image is pushed."
  type        = string
  default     = ""
}
