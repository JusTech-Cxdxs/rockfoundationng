# QuickBooks and EJO: how the two link up

For the accountant at Rock Foundation Automobile.

**QuickBooks Desktop keeps all the finance and all the stock**: estimates,
invoices, payments, receipts, credit notes, the parts and their prices. EJO
keeps the operations: customers, vehicles, the front desk, Job Cards, the
workshop, the gate and the customer portal. EJO holds no amount and no stock,
and sends nothing to QuickBooks. The two are linked by numbers.

## The Job Card number is the link

Every Job Card has its number at the top of the page, for example
`JC-2026-000123`.

When you write the estimate or the invoice for a job in QuickBooks, put the
Job Card number in the **Memo** field (or the P.O. No. field if you prefer).
Anyone can then search QuickBooks for the Job Card number, or search EJO for
it, and land on the same job.

## What you see in EJO (Accounts and the Owner)

On each Job Card:

- **Parts needed**: what the technician or supervisor says the job needs
  (part, quantity, note). No prices. Use it to write the estimate in
  QuickBooks.
- **QuickBooks estimate no.** and **QuickBooks invoice no.**: type the
  numbers QuickBooks gave the estimate and the invoice, and press
  *Save QuickBooks numbers*. Letters, digits and `- / . #` only, up to 40
  characters; leave a box blank to clear it. Only Accounts and the Owner see
  or change these two boxes, and every change is kept in the audit trail.

**Workshop → Ready to invoice** lists every Job Card whose work is finished
(completed, ready for collection, closed or checked out) and that has no
QuickBooks invoice number yet, oldest first. It shows the Job Card number,
the customer, the vehicle and the date the work was finished. Once you save
the invoice number on the Job Card, it leaves the list.

## A normal day

1. A technician lists the parts a job needs on the Job Card.
2. You read the Job Card and its parts needed, write the estimate in
   QuickBooks with the Job Card number in the Memo, and type the QuickBooks
   estimate number on the Job Card. The workshop sends the estimate to the
   customer from QuickBooks.
3. When the work is finished, the Job Card appears on Ready to invoice.
4. You write the invoice in QuickBooks (Job Card number in the Memo), take
   payment there, and type the QuickBooks invoice number on the Job Card.

## Customers and vehicles

Customers are kept in both: EJO for the workshop, QuickBooks for the
accounts. Use the same customer name in both so they are easy to match. Front
Desk can export EJO's customer list to Excel if you want to check it against
QuickBooks.

## If finance is moved into EJO later

EJO still has its own money and parts store areas, switched off in this
edition (`packages/utils/src/edition.ts`). Nothing was deleted; switching
them on brings back estimates, invoices, payments, the parts store and the
QuickBooks export (Money → QuickBooks).
