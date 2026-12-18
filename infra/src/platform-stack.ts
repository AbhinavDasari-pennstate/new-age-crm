import { RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import type { Construct } from "constructs";
import { REGION, type Environment } from "./college-config";

export const AVAILABILITY_ZONES = ["ap-south-1a", "ap-south-1b"];

export interface PlatformStackProps extends StackProps {
  environment: Environment;
  account: string;
}

/** What every college in one environment shares: the network and the image registry. */
export class PlatformStack extends Stack {
  readonly vpc: ec2.Vpc;
  readonly repository: ecr.Repository;

  constructor(scope: Construct, id: string, props: PlatformStackProps) {
    super(scope, id, { ...props, env: { account: props.account, region: REGION } });
    const { environment } = props;

    this.vpc = new ec2.Vpc(this, "Vpc", {
      availabilityZones: AVAILABILITY_ZONES,
      // One NAT gateway per zone in production so one zone failing does not cut egress.
      natGateways: environment === "production" ? AVAILABILITY_ZONES.length : 1,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "private", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
      ],
      // Document traffic to S3 stays off the NAT gateway.
      gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
    });

    this.repository = new ecr.Repository(this, "Images", {
      repositoryName: `newage-${environment}`,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      imageScanOnPush: true,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ maxImageCount: 30, description: "keep the last 30 images" }],
    });
  }
}
