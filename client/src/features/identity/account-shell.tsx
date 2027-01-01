import { AccountFrame, type AccountFrameProps } from "./account-frame";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";
import { WakeService } from "./wake-service";

export function AccountShell({ children, ...props }: AccountFrameProps) {
  return (
    <>
      <WakeService />
      <AccountFrame {...props}>{clerkConfigured() ? children : <SignInUnavailable />}</AccountFrame>
    </>
  );
}
