import { AccountLinks, StartLink } from "./session-links";
import { TwinLogo } from "@/components/brand/twin-logo";
import { CampaignCanvas } from "./canvas";
import { Faq } from "./faq";
import { FeatureBook } from "./feature-book";
import { Gallery } from "./gallery";
import { LandingHeader } from "./header";
import { Hero } from "./hero";
import { Icon } from "./icons";
import { PlatformTabs } from "./platform-tabs";
import { Pricing } from "./pricing";
import { Reveal } from "./reveal";
import "./landing.css";

/** The public home page, built from the approved prototype (AdAura-Prototype-Reference/index.html). */
export function LandingPage() {
  return (
    <div className="landing" id="top">
      <LandingHeader />
      <main>
        <Hero />
        <section id="studio" className="wrap" aria-labelledby="ecosystem-heading">
          <div className="eyebrow">Inside AdAura</div>
          <h2 id="ecosystem-heading">
            Your entire marketing team. <em>In one platform.</em>
          </h2>
          <FeatureBook />
        </section>
        <section id="workflow" aria-labelledby="workflow-title">
          <div className="wrap">
            <div className="eyebrow">Interactive campaign canvas</div>
            <h2 id="workflow-title">
              See how it <em>comes together.</em>
            </h2>
            <CampaignCanvas />
          </div>
        </section>
        <section id="campaigns" className="wrap campaigns">
          <div className="campaign-copy">
            <div className="eyebrow">Campaign gallery</div>
            <h2>
              From product <br />
              to <em>campaign.</em>
            </h2>
            <p>Show the details of a sneaker, the fit of a crossbody bag or the drape of a kurta. Compare each product photo with the finished ad.</p>
            <StartLink className="textlink">
              Start with a product photo <span aria-hidden="true">↗</span>
            </StartLink>
          </div>
          <Gallery />
        </section>
        <section id="platform" aria-labelledby="platform-title">
          <div className="wrap">
            <h2 id="platform-title">
              Everything you need to run
              <br />
              <em>your fashion campaigns.</em>
            </h2>
            <PlatformTabs />
          </div>
        </section>
        <section id="pricing" aria-labelledby="pricing-title">
          <div className="wrap">
            <div className="eyebrow">Pricing</div>
            <h2 id="pricing-title">
              Simple pricing. <em>Room to grow.</em>
            </h2>
            <Pricing />
            <p>
              Test-mode prices. Ad spend is separate. <a href="#faq">How do credits work?</a>
            </p>
          </div>
        </section>
        <section className="wrap questions" id="faq">
          <h2>
            Common <em>questions.</em>
          </h2>
          <Faq />
        </section>
        <section className="end">
          <h2>
            Ready for your <em>next campaign?</em>
          </h2>
          <StartLink className="btn">
            Get started <Icon name="arrow" size={19} />
          </StartLink>
        </section>
      </main>
      <footer className="wrap">
        <TwinLogo href="#top" className="logo" />
        <AccountLinks footer />
        <a href="#top">Back to top ↑</a>
      </footer>
      <Reveal />
    </div>
  );
}
