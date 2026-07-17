terraform {
  backend "s3" {
    bucket         = "asset-mgr-tfstate-104322895649"
    key            = "envs/prod/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "asset-mgr-tf-lock"
    encrypt        = true
  }
}
