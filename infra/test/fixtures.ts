import type { App } from "aws-cdk-lib";
import { buildInfra, type InfraConfig } from "../src/app";
import { exampleConfig, EXAMPLE_ACCOUNT, EXAMPLE_SECRET, exampleCollege } from "../src/example-config";

export const FAKE_ACCOUNT = EXAMPLE_ACCOUNT;
export const FAKE_SECRET = EXAMPLE_SECRET;
export const fakeCollege = exampleCollege;
export const fakeConfig = exampleConfig;
export const fakeApp = (config: InfraConfig = exampleConfig()): App => buildInfra(config);
