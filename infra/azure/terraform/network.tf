resource "azurerm_virtual_network" "main" {
  name                = "vnet-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  address_space       = ["10.20.0.0/16"]
  tags                = local.tags
}

# The Container Apps environment (workload profiles need at least a /27, delegated).
resource "azurerm_subnet" "apps" {
  name                 = "snet-apps"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.20.0.0/27"]
  delegation {
    name = "container-apps"
    service_delegation {
      name    = "Microsoft.App/environments"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

# The two VMs. New VNets are private by default since 31 March 2026; default outbound access
# gives the VMs internet egress with no public IP (public IPv4 is not free).
resource "azurerm_subnet" "vms" {
  name                            = "snet-vms"
  resource_group_name             = azurerm_resource_group.main.name
  virtual_network_name            = azurerm_virtual_network.main.name
  address_prefixes                = ["10.20.1.0/27"]
  default_outbound_access_enabled = true
}

resource "azurerm_network_security_group" "vms" {
  name                = "nsg-${local.name}-vms"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags

  # Redis on VM-A: only the API subnet and the VM subnet may connect.
  security_rule {
    name                       = "redis-from-api"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "6379"
    source_address_prefix      = azurerm_subnet.apps.address_prefixes[0]
    destination_address_prefix = local.queue_ip
  }
  security_rule {
    name                       = "redis-from-vms"
    priority                   = 110
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "6379"
    source_address_prefix      = azurerm_subnet.vms.address_prefixes[0]
    destination_address_prefix = local.queue_ip
  }
  # Azure's defaults allow all traffic inside the VNet; nothing else may reach the VMs.
  # The internet is already denied by the default DenyAllInBound rule. No SSH rule exists:
  # administration uses run-command through the Azure control plane.
  security_rule {
    name                       = "deny-other-vnet"
    priority                   = 4000
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "VirtualNetwork"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "vms" {
  subnet_id                 = azurerm_subnet.vms.id
  network_security_group_id = azurerm_network_security_group.vms.id
}
