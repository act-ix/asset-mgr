// P1-05 plan assertions (INF-304, CI-411): the RDS instance must never be
// publicly accessible, must be encrypted, and must keep deletion protection.
package test

import (
	"testing"

	"github.com/gruntwork-io/terratest/modules/terraform"
	"github.com/stretchr/testify/require"
)

func TestRDSInstanceFlags(t *testing.T) {
	t.Parallel()

	opts := &terraform.Options{
		TerraformDir: "../envs/dev",
		PlanFilePath: "tfplan-test-rds",
		Lock:         false,
	}

	plan := terraform.InitAndPlanAndShowWithStruct(t, opts)

	found := false
	for addr, res := range plan.ResourcePlannedValuesMap {
		if res.Type != "aws_db_instance" {
			continue
		}
		found = true
		v := res.AttributeValues

		require.Equalf(t, false, v["publicly_accessible"],
			"%s: publicly_accessible must be false (INF-304)", addr)
		require.Equalf(t, true, v["storage_encrypted"],
			"%s: storage must be KMS-encrypted (INF-304)", addr)
		require.Equalf(t, true, v["deletion_protection"],
			"%s: deletion protection must stay on (INF-304)", addr)
		require.Equalf(t, true, v["manage_master_user_password"],
			"%s: master credential must be RDS-managed in Secrets Manager (P1-06 amendment)", addr)
	}

	require.True(t, found, "expected at least one aws_db_instance in the plan")
}
