import * as ses from "aws-cdk-lib/aws-ses";
import { Construct } from "constructs";
import { resourcePrefix, type CollegeConfig, type Environment } from "./college-config";

/** SES in ap-south-1: one sending domain with DKIM and one configuration set per college. */
export class CollegeMail extends Construct {
  readonly configurationSet: ses.ConfigurationSet;
  readonly identity: ses.EmailIdentity;

  constructor(scope: Construct, id: string, props: { college: CollegeConfig; environment: Environment }) {
    super(scope, id);
    this.configurationSet = new ses.ConfigurationSet(this, "ConfigSet", {
      configurationSetName: resourcePrefix(props.college.id, props.environment),
      tlsPolicy: ses.ConfigurationSetTlsPolicy.REQUIRE,
      reputationMetrics: true,
      sendingEnabled: true,
      suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    });
    this.identity = new ses.EmailIdentity(this, "Identity", {
      identity: ses.Identity.domain(props.college.sesDomain),
      configurationSet: this.configurationSet,
      dkimSigning: true,
    });
  }
}
