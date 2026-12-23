/**
 * Library + canteen rows for the security suites' seeded school (P2-B). Every free-text
 * field carries the school's marker so a cross-tenant leak is visible.
 */
import { prisma } from "../communication.fixtures";
import type { School } from "../communication.fixtures";

export async function seedLibraryCanteen(sc: School, marker: string): Promise<Record<string, string>> {
  const { tenantId } = sc;
  const tag = marker.slice(-8);
  const book = await prisma.libraryBook.create({ data: { tenantId, title: `${marker} book`, author: `${marker} author`, language: "Urdu", category: "Poetry" } });
  const copy = await prisma.libraryCopy.create({ data: { tenantId, bookId: book.id, accessionNumber: `ACC-${tag}-1`, barcode: `BC-${tag}-1`, status: "ON_LOAN", notes: `${marker} copy` } });
  const spare = await prisma.libraryCopy.create({ data: { tenantId, bookId: book.id, accessionNumber: `ACC-${tag}-2`, status: "ON_LOAN" } });
  const loan = await prisma.libraryLoan.create({ data: { tenantId, copyId: copy.id, bookId: book.id, borrowerId: sc.s1.id, borrowerRole: "STUDENT", dueDate: new Date(Date.now() - 3 * 86400000), issuedBy: sc.admin.id, remarks: `${marker} loan` } });
  await prisma.libraryLoan.create({ data: { tenantId, copyId: spare.id, bookId: book.id, borrowerId: sc.s4.id, borrowerRole: "STUDENT", dueDate: new Date(Date.now() + 5 * 86400000), issuedBy: sc.admin.id } });
  const hold = await prisma.libraryHold.create({ data: { tenantId, bookId: book.id, userId: sc.s2.id, userRole: "STUDENT" } });

  const item = await prisma.canteenItem.create({ data: { tenantId, nameEn: `${marker} biryani`, nameUr: "بریانی", price: 150, availableDays: [0, 1, 2, 3, 4, 5, 6], description: `${marker} item` } });
  const wallet = await prisma.canteenWallet.create({ data: { tenantId, studentId: sc.s1.id, balance: 500 } });
  const order = await prisma.canteenOrder.create({
    data: {
      tenantId, orderNumber: `L-${tag}`, studentId: sc.s1.id, classId: sc.class1.id, sectionId: sc.sectionA.id, placedBy: sc.parent1.id, placedByRole: "PARENT",
      forDate: new Date(Date.now() + 86400000), total: 150, notes: `${marker} order`,
      items: { create: [{ tenantId, itemId: item.id, nameEn: item.nameEn, unitPrice: 150, quantity: 1, lineTotal: 150 }] },
    },
  });
  const topup = await prisma.canteenWalletTxn.create({ data: { tenantId, walletId: wallet.id, studentId: sc.s1.id, type: "TOPUP", amount: 300, status: "PENDING", method: "JAZZCASH", gateway: "mock", gatewayRef: `MOCK-CNT-${marker}`, initiatedBy: sc.parent1.id, remarks: `${marker} topup` } });
  return { libraryBook: book.id, libraryCopy: copy.id, libraryLoan: loan.id, libraryHold: hold.id, canteenItem: item.id, canteenOrder: order.id, canteenTopup: topup.id };
}

/** Tables to include in the "school B is untouched" snapshot. */
export const P2B_TABLES = ["LibraryBook", "LibraryCopy", "LibraryLoan", "LibraryHold", "CanteenItem", "CanteenWallet", "CanteenWalletTxn", "CanteenOrder", "CanteenOrderItem", "StaffModuleGrant"];
