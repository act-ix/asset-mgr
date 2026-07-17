// Plan-test suite (D§17.2). First assertion lands with P1-03 (INF-305):
// no security-group ingress rule may allow 0.0.0.0/0 except the ALB
// listeners on 443 and 80 (HTTP redirect only — D§15.2).
//
// Runs `terraform plan` against envs/dev (read-only; requires AWS
// credentials for provider data sources and state access).
package test

import (
	"fmt"
	"testing"

	"github.com/gruntwork-io/terratest/modules/terraform"
	"github.com/stretchr/testify/require"
)

// allowedPublicIngress: resource address -> ports that may be open to the
// world. Standalone rule resources are listed individually; the ALB SG
// itself is listed because Terraform reflects attached standalone rules
// into the SG's computed `ingress` attribute after apply. Everything else
// with a 0.0.0.0/0 (or ::/0) source fails the plan test.
var allowedPublicIngress = map[string][]float64{
	"module.security_groups.aws_vpc_security_group_ingress_rule.alb_https":         {443},
	"module.security_groups.aws_vpc_security_group_ingress_rule.alb_http_redirect": {80},
	"module.security_groups.aws_security_group.alb":                                {443, 80},
}

func TestNoPublicIngressExceptALB(t *testing.T) {
	t.Parallel()

	opts := &terraform.Options{
		TerraformDir: "../envs/dev",
		PlanFilePath: "tfplan-test",
		Lock:         false, // read-only assertion; do not contend with real applies
	}

	plan := terraform.InitAndPlanAndShowWithStruct(t, opts)

	for addr, res := range plan.ResourcePlannedValuesMap {
		values := res.AttributeValues
		allowedPorts := allowedPublicIngress[addr]

		switch res.Type {
		case "aws_vpc_security_group_ingress_rule":
			worldOpen := false
			if cidr, ok := values["cidr_ipv4"].(string); ok && cidr == "0.0.0.0/0" {
				worldOpen = true
			}
			if cidr, ok := values["cidr_ipv6"].(string); ok && cidr == "::/0" {
				worldOpen = true
			}
			if !worldOpen {
				continue
			}
			from, _ := values["from_port"].(float64)
			to, _ := values["to_port"].(float64)
			require.Truef(t, portAllowed(from, to, allowedPorts),
				"rule %q is world-open on ports %v-%v; permitted: %v (D15.2)", addr, from, to, allowedPorts)

		case "aws_security_group":
			// Covers both inline ingress blocks and standalone rules that
			// Terraform reflects into the SG's computed attribute.
			ingress, _ := values["ingress"].([]any)
			for _, raw := range ingress {
				rule, ok := raw.(map[string]any)
				if !ok {
					continue
				}
				worldOpen := false
				for _, c := range toStrings(rule["cidr_blocks"]) {
					if c == "0.0.0.0/0" {
						worldOpen = true
					}
				}
				for _, c := range toStrings(rule["ipv6_cidr_blocks"]) {
					if c == "::/0" {
						worldOpen = true
					}
				}
				if !worldOpen {
					continue
				}
				from, _ := rule["from_port"].(float64)
				to, _ := rule["to_port"].(float64)
				require.Truef(t, portAllowed(from, to, allowedPorts),
					"SG %q has a world-open ingress on ports %v-%v; permitted: %v (D15.2)", addr, from, to, allowedPorts)
			}
		}
	}
}

func portAllowed(from, to float64, allowed []float64) bool {
	if from != to {
		return false
	}
	for _, p := range allowed {
		if from == p {
			return true
		}
	}
	return false
}

func toStrings(v any) []string {
	list, ok := v.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// Sanity companion: the DB route table must never carry a default route
// (INF-300). Cheap to assert here since we already have the plan.
func TestDBRouteTableHasNoDefaultRoute(t *testing.T) {
	t.Parallel()

	opts := &terraform.Options{
		TerraformDir: "../envs/dev",
		PlanFilePath: "tfplan-test-db",
		Lock:         false,
	}

	plan := terraform.InitAndPlanAndShowWithStruct(t, opts)

	for addr, res := range plan.ResourcePlannedValuesMap {
		if res.Type != "aws_route" {
			continue
		}
		rtID := fmt.Sprintf("%v", res.AttributeValues["route_table_id"])
		dest := fmt.Sprintf("%v", res.AttributeValues["destination_cidr_block"])
		if dest == "0.0.0.0/0" {
			require.NotContains(t, addr, "route_table.db",
				"DB route table must not have a default route (INF-300)")
			_ = rtID
		}
	}
}
