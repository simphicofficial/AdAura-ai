import { AccountFrame, type AccountFrameProps } from "./account-frame";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";

export function AccountShell({ children, ...props }: AccountFrameProps) {
  return <AccountFrame {...props}>{clerkConfigured() ? children : <SignInUnavailable />}</AccountFrame>;
}
