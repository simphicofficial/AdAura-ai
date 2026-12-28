"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Search } from "lucide-react";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from "@/components/ui/input-group";

/** A password field with a show and hide button. */
export function PasswordInput(props: Omit<ComponentProps<"input">, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <InputGroup>
      <InputGroupInput type={visible ? "text" : "password"} autoComplete="current-password" {...props} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-sm" aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

/** A search field with a leading magnifier. Give it an `aria-label` when there is no visible label. */
export function SearchInput(props: Omit<ComponentProps<"input">, "type">) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput type="search" {...props} />
    </InputGroup>
  );
}

/** An input with fixed text or an icon in front: a currency code, `https://`, a tag. */
export function AffixInput({ prefix, ...props }: Omit<ComponentProps<"input">, "prefix"> & { prefix: ReactNode }) {
  return (
    <InputGroup>
      <InputGroupAddon className="pl-3">
        <InputGroupText>{prefix}</InputGroupText>
      </InputGroupAddon>
      <InputGroupInput {...props} />
    </InputGroup>
  );
}
