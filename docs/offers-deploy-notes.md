# Offers on the storefront: what ships and how to check it

## What this changes

A merchant can run a discount on one product, a whole category, or the whole shop, and the storefront
shows the discounted price with the old price struck through and the merchant's own words underneath.
The offer is data, so the till never has to know about it: a till save writes the product object and
deletes hidden products, and it can no longer erase an offer, because offers live in their own nodes.

## Where the data lives

```
storefrontPublic/<store>/offers/<productCode>      one product
storefrontPublic/<store>/offers/_category/<catKey> one category
storefrontPublic/<store>/offers/_shop              the whole shop
storefrontPublic/<store>/siteVisibility/<productCode>   { visible: false } hides the product
```

An offer is a small object:

```json
{ "kind": "amount" | "percent", "value": 16, "startsAt": "2026-12-01T00:00:00Z", "endsAt": "2026-12-08T00:00:00Z", "text": "عرض الأسبوع" }
```

- `kind: "amount"` makes `value` the new price in pounds; `kind: "percent"` takes `value` percent off.
  A percentage is capped at 90 so a typo cannot empty the shop.
- `endsAt` is required and must be a date. `startsAt` is optional; without it the offer runs immediately.
- `text` is optional, shown under the price, trimmed at 140 characters.
- An offer is ignored unless the resulting price is above zero and strictly below the till price, so a
  mistyped offer can never raise a price or invent a discount.

The deepest running offer wins and only one applies: the product's own offer, then its category's, then
the shop's.

## How the page reads it

1. One shallow read of the store node lists which nodes exist.
2. `offers` and `siteVisibility` are fetched only when the shallow read says they are there.

A store that has never had an offer therefore costs one small request and produces **no 404s**. Two 404s
on every load of every store would fill the log with noise and hide the real error when one arrives.

If the shallow read itself fails, the page asks for both nodes anyway: a store that has an offer must
still show it, and one wasted 404 is better than a silently missing discount.

## Two kinds of hiding, both deliberate

- `siteVisibility/<code>.visible === false`: the product is off the site but still sellable in the till.
- A product with no usable price (missing, not a number, or zero) is hidden from the site and **counted**,
  so the merchant's control screen can say how many are hidden and why. A card at 0.00 is an invitation
  to order at zero, and a card that vanishes with no explanation is the other way to lose his trust.
  The count is exposed as `window.SE_SITE_STATS.hiddenNoPrice`.

A product with no name is left alone: an ugly card at a real price is not a money risk.

## The case nobody tests after launch: an expired offer

**An offer whose `endsAt` has passed is meant to be silent.** The card falls back to the till price: no
discounted price, no struck price, no offer line, no error, no console message. This is the normal state
of every offer that ever ran, and it is the one that will be seen most often in a year's time.

Check it after every launch, in two minutes:

1. Set an offer's `endsAt` to a time in the past and reload the store page.
2. The card shows the plain till price and nothing else. That is correct, not broken.
3. Set `endsAt` to a few minutes ahead, reload: the discount appears. Wait past the end, reload: it is gone.

An offer with no `endsAt`, or an `endsAt` that is not a date, never runs. That is also deliberate: a
discount with no end is a mistake waiting to cost the merchant money.

## Before any offer goes live: the order path

Under Firebase the site is the authority on price: it computes the offer price, shows it on the card and
in the product sheet, and the order record it writes carries that price. The till must apply the same
rule when it reads the order - product beats category beats shop, one offer only, 90% cap, an offer above
the shelf price refused, `endsAt` required - so the price the customer saw is the price the shop takes.

Until the cart and the order total apply the offer, the card can say 16.00 and the cart 20.00 for the
same product. That is the state to avoid: switch an offer on only once the cart, the order record and the
till all agree.

## What this branch does not include

- The save on the control screen. It writes to Firebase with the merchant's own authentication, and that
  is the next piece of work.
- The till side: the Windows cashier and the Android cashier apply the same offer when they read an order.
- The deploy itself. This branch is not merged and not deployed.
