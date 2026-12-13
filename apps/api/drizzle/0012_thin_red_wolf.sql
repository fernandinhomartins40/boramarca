ALTER TABLE "salons" ADD COLUMN "booking_slug" text;--> statement-breakpoint
ALTER TABLE "salons" ADD CONSTRAINT "salons_booking_slug_unique" UNIQUE("booking_slug");