"use client";

// Sample content for the Phase 2 primitives. Nothing here calls the API or changes data.
import { useState } from "react";
import { ArrowRight, Check, MoreHorizontal, Pencil, Settings, Tag, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ChoiceGroup, FieldRow, FormField } from "@/components/app/form";
import { AffixInput, PasswordInput, SearchInput } from "@/components/app/inputs";
import { TwinLoader } from "@/components/brand/twin-loader";
import { TwinLogo } from "@/components/brand/twin-logo";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function Block({ title, children }: Readonly<{ title: string; children: React.ReactNode }>) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[19px] leading-[26px] font-semibold">{title}</h2>
      <Card className="gap-5 px-6">{children}</Card>
    </section>
  );
}

const row = "flex flex-wrap items-center gap-2.5";

export function Primitives() {
  const [done, setDone] = useState("");
  return (
    <>
      <Block title="Logo and loader">
        <div className="flex flex-wrap items-center gap-10">
          <TwinLogo href="#top" />
          <p className="text-sm text-muted-foreground">Point at the mark or tab to it.</p>
          <TwinLoader label="Preparing your workspace" />
        </div>
      </Block>

      <Block title="Buttons, links and icon buttons">
        <div className={row}>
          <Button>
            <Check aria-hidden="true" data-icon="inline-start" />
            Approve plan
          </Button>
          <Button variant="outline">
            <Pencil aria-hidden="true" data-icon="inline-start" />
            Edit plan
          </Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="destructive">Disconnect</Button>
          <Button variant="soft">Add product</Button>
          <Button variant="link">
            View calendar
            <ArrowRight aria-hidden="true" data-icon="inline-end" />
          </Button>
        </div>
        <div className={row}>
          <Button size="lg">
            Continue
            <ArrowRight aria-hidden="true" data-icon="inline-end" />
          </Button>
          <Button size="sm" variant="outline">
            Small
          </Button>
          <Button size="icon" variant="outline" aria-label="Settings">
            <Settings aria-hidden="true" />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Delete">
            <Trash2 aria-hidden="true" />
          </Button>
          <Button loading loadingText="Saving">
            Save
          </Button>
          <Button disabled>Disabled</Button>
        </div>
      </Block>

      <Block title="Fields">
        <FieldRow>
          <FormField label="Campaign name" htmlFor="f-name" hint="Only your team sees this.">
            <AffixInput id="f-name" prefix={<Tag aria-hidden="true" />} defaultValue="Winter wedding edit" />
          </FormField>
          <FormField label="Product link" htmlFor="f-url" error="Enter a full web address." errorId="f-url-error">
            <Input id="f-url" type="url" defaultValue="shop" aria-invalid="true" aria-describedby="f-url-error" />
          </FormField>
          <FormField label="Password" htmlFor="f-password">
            <PasswordInput id="f-password" defaultValue="sample-only" />
          </FormField>
          <FormField label="Search" htmlFor="f-search">
            <SearchInput id="f-search" placeholder="Search campaigns" />
          </FormField>
          <FormField label="Number of looks" htmlFor="f-count">
            <Input id="f-count" type="number" defaultValue={4} />
          </FormField>
          <FormField label="Daily budget" htmlFor="f-budget">
            <AffixInput id="f-budget" prefix="PKR" type="number" defaultValue={2500} />
          </FormField>
          <FormField label="Launch date" htmlFor="f-date">
            <Input id="f-date" type="date" defaultValue="2027-01-15" />
          </FormField>
          <FormField label="Disabled" htmlFor="f-off">
            <Input id="f-off" disabled defaultValue="Cannot be changed" />
          </FormField>
        </FieldRow>
        <FormField label="Offer notes" htmlFor="f-notes" optional>
          <Textarea id="f-notes" placeholder="Anything the plan should know" />
        </FormField>
      </Block>

      <Block title="Selects, choices and switches">
        <FieldRow>
          <FormField label="Fashion category" htmlFor="s-category">
            <NativeSelect id="s-category" defaultValue="lawn">
              <NativeSelectOption value="lawn">Unstitched lawn</NativeSelectOption>
              <NativeSelectOption value="pret">Ready to wear</NativeSelectOption>
              <NativeSelectOption value="formal">Formal and wedding</NativeSelectOption>
            </NativeSelect>
          </FormField>
          <FormField label="Disabled select" htmlFor="s-off">
            <NativeSelect id="s-off" disabled defaultValue="a">
              <NativeSelectOption value="a">Not available</NativeSelectOption>
            </NativeSelect>
          </FormField>
        </FieldRow>
        <ChoiceGroup
          legend="Objective"
          name="objective"
          defaultValue="sales"
          options={[
            { value: "sales", label: "Sales", description: "Get orders" },
            { value: "traffic", label: "Traffic", description: "Visit your shop" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-6">
          <Label>
            <Checkbox defaultChecked /> I checked the prices
          </Label>
          <Label>
            <Checkbox /> Unchecked
          </Label>
          <Label>
            <Checkbox disabled /> Disabled
          </Label>
          <Label>
            <Switch defaultChecked /> Email me
          </Label>
          <Label>
            <Switch /> Off
          </Label>
          <RadioGroup defaultValue="a" className="flex w-auto gap-5" aria-label="Language">
            <Label>
              <RadioGroupItem value="a" /> English
            </Label>
            <Label>
              <RadioGroupItem value="b" /> Urdu
            </Label>
          </RadioGroup>
        </div>
        <Tabs defaultValue="7">
          <TabsList aria-label="Range">
            <TabsTrigger value="7">7 days</TabsTrigger>
            <TabsTrigger value="30">30 days</TabsTrigger>
            <TabsTrigger value="90">90 days</TabsTrigger>
            <TabsTrigger value="all" disabled>
              All
            </TabsTrigger>
          </TabsList>
          <TabsContent value="7">Last 7 days.</TabsContent>
          <TabsContent value="30">Last 30 days.</TabsContent>
          <TabsContent value="90">Last 90 days.</TabsContent>
        </Tabs>
        <Tabs defaultValue="brief">
          <TabsList variant="line" aria-label="Campaign sections">
            <TabsTrigger value="brief">Brief</TabsTrigger>
            <TabsTrigger value="plan">Plan</TabsTrigger>
            <TabsTrigger value="ads">Photos and ads</TabsTrigger>
          </TabsList>
        </Tabs>
      </Block>

      <Block title="Badges, avatars, menus and dialogs">
        <div className={row}>
          <Badge variant="live" dot="onyx">Live</Badge>
          <Badge variant="secondary" dot="crimson">Needs approval</Badge>
          <Badge variant="danger" dot="rusty">Failed</Badge>
          <Badge variant="secondary" dot="grey">Draft</Badge>
          <Badge variant="success">Approved</Badge>
          <Badge variant="warning">Expiring</Badge>
          <Avatar size="lg">
            <AvatarFallback>ZK</AvatarFallback>
          </Avatar>
        </div>
        <div className={row}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Tooltip</Button>
            </TooltipTrigger>
            <TooltipContent>Shown on hover and focus</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="More actions">
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-48" align="start">
              <DropdownMenuItem>Rename</DropdownMenuItem>
              <DropdownMenuItem>Duplicate</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive">Archive</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite a teammate</DialogTitle>
                <DialogDescription>Sample only. Nothing is sent.</DialogDescription>
              </DialogHeader>
              <FormField label="Email" htmlFor="d-email">
                <Input id="d-email" type="email" />
              </FormField>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Side panel</Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>History</SheetTitle>
                <SheetDescription>Sample panel.</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
          <ConfirmDialog
            trigger={<Button variant="destructive">Disconnect</Button>}
            title="Disconnect this account?"
            description="Sample only. Nothing is disconnected."
            confirmLabel="Disconnect"
            destructive
            onConfirm={() => setDone("Confirmed")}
          />
          <span role="status" className="text-sm text-muted-foreground">
            {done}
          </span>
        </div>
      </Block>
    </>
  );
}
