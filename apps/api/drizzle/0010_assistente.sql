CREATE TABLE "assistant_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"professional_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hardware_id" text,
	"token_hash" text NOT NULL,
	"last_seen_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "assistant_devices" ADD CONSTRAINT "assistant_devices_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_devices_token_uq" ON "assistant_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "assistant_devices_professional_idx" ON "assistant_devices" USING btree ("professional_id");