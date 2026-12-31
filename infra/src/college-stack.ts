import { CfnOutput, Stack, type StackProps } from "aws-cdk-lib";
import type * as ec2 from "aws-cdk-lib/aws-ec2";
import type * as ecr from "aws-cdk-lib/aws-ecr";
import { Construct } from "constructs";
import { REGION, validateCollege, type CollegeConfig, type Environment } from "./college-config";
import { CollegeGlitchtip } from "./glitchtip";
import { CollegeMail } from "./mail";
import { CollegeObservability } from "./observability";
import { CollegeService } from "./service";
import { CollegeStorage } from "./storage";

export interface CollegeStackProps extends StackProps {
  college: CollegeConfig;
  environment: Environment;
  account: string;
  vpc: ec2.IVpc;
  repository: ecr.IRepository;
  imageTag: string;
  originVerifySecret: string;
}

/** Everything one college needs in one environment. Adding a college is adding a config, nothing else. */
export class CollegeStack extends Stack {
  constructor(scope: Construct, id: string, props: CollegeStackProps) {
    super(scope, id, { ...props, env: { account: props.account, region: REGION } });
    const problems = validateCollege(props.college, props.environment);
    if (problems.length > 0) throw new Error(`College ${props.college.id}: ${problems.join("; ")}`);

    const { college, environment, account } = props;
    const storage = new CollegeStorage(this, "Storage", { college, environment, account });
    const mail = new CollegeMail(this, "Mail", { college, environment });
    const service = new CollegeService(this, "Service", { ...props, storage, mail });
    new CollegeObservability(this, "Observability", { college, environment, account, storage, appLogGroups: service.appLogGroups });
    if (college.errorsDomain) new CollegeGlitchtip(this, "Glitchtip", { college, environment, vpc: props.vpc, storage, service });

    new CfnOutput(this, "PublicUrl", { value: `https://${college.cloudFrontCertificateArn ? college.domain : service.distribution.distributionDomainName}` });
    new CfnOutput(this, "CloudFrontDomain", { value: service.distribution.distributionDomainName, description: `Point ${college.domain} here (CNAME)` });
    new CfnOutput(this, "OriginTarget", { value: service.alb.loadBalancerDnsName, description: `Point ${college.originDomain} here (CNAME)` });
    // Three DNS records the college publishes once so SES can sign its mail.
    const id1 = mail.identity;
    new CfnOutput(this, "SesDkim1", { value: `${id1.dkimDnsTokenName1} CNAME ${id1.dkimDnsTokenValue1}` });
    new CfnOutput(this, "SesDkim2", { value: `${id1.dkimDnsTokenName2} CNAME ${id1.dkimDnsTokenValue2}` });
    new CfnOutput(this, "SesDkim3", { value: `${id1.dkimDnsTokenName3} CNAME ${id1.dkimDnsTokenValue3}` });
  }
}
