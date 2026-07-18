# tflint config (IAC-403, D§16). The aws ruleset catches invalid instance
# types/AMIs/ARNs that terraform validate cannot.
plugin "terraform" {
  enabled = true
  preset  = "recommended"
}

plugin "aws" {
  enabled = true
  version = "0.45.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}
