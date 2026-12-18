import { buildInfra } from "./app";
import { loadInfraConfig } from "./load-config";

// Entry point for the CDK CLI (`cdk deploy`, `cdk list`). Reads infra/environments.json and infra/colleges/*.json.
buildInfra(loadInfraConfig()).synth();
