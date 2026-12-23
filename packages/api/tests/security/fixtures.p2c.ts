/**
 * Transport + alumni rows for the security suites' seeded school (P2-C). Every free-text
 * field carries the school's marker so a cross-tenant leak is visible.
 */
import { randomUUID } from "crypto";
import { prisma } from "../communication.fixtures";
import type { School } from "../communication.fixtures";

export async function seedTransportAlumni(sc: School, marker: string): Promise<Record<string, string>> {
  const { tenantId, code } = sc;
  const tag = marker.slice(-8);
  const mk = (role: "DRIVER" | "ALUMNI", prefix: string, first: string) =>
    prisma.user.create({ data: { uniqueId: `${prefix}-${code}-${randomUUID().slice(0, 4).toUpperCase()}`, passwordHash: "x", role, tenantId, firstName: first, lastName: `${marker} person`, phone: "03001234567", address: `${marker} house`, isActive: true } });
  const driver = await mk("DRIVER", "DRV", "Driver");
  await prisma.driver.create({ data: { userId: driver.id, tenantId, licenseNumber: `LIC-${tag}`, notes: `${marker} driver` } });
  const vehicle = await prisma.transportVehicle.create({ data: { tenantId, plateNumber: `VAN-${tag}`, name: `${marker} van`, capacity: 10, driverId: driver.id, helperName: `${marker} helper` } });
  const route = await prisma.transportRoute.create({ data: { tenantId, name: `${marker} route`, description: `${marker} route notes`, vehicleId: vehicle.id } });
  const stop = await prisma.transportStop.create({ data: { tenantId, routeId: route.id, name: `${marker} stop`, lat: 31.48, lng: 74.32, sequence: 1, pickupTime: "07:00" } });
  const assignment = await prisma.transportAssignment.create({ data: { tenantId, studentId: sc.s1.id, routeId: route.id, stopId: stop.id } });
  const trip = await prisma.transportTrip.create({
    data: { tenantId, vehicleId: vehicle.id, routeId: route.id, driverId: driver.id, type: "PICKUP", delayNote: `${marker} delay`, lastLat: 31.5, lastLng: 74.3, lastPositionAt: new Date(), riders: { create: [{ tenantId, studentId: sc.s1.id, stopId: stop.id }] }, positions: { create: [{ tenantId, lat: 31.5, lng: 74.3 }] } },
  });

  const alumnus = await mk("ALUMNI", "ALM", "Alumnus");
  await prisma.alumniProfile.create({ data: { userId: alumnus.id, tenantId, batchYear: 2020, formerStudentId: alumnus.uniqueId.replace("ALM-", "STD-"), currentCity: `${marker} city`, occupation: `${marker} job`, bio: `${marker} bio`, showInDirectory: true, showCity: true, showOccupation: true, mentorshipOptIn: true, mentorshipTopics: `${marker} topics` } });
  const post = await prisma.alumniPost.create({ data: { tenantId, authorId: sc.principal.id, kind: "EVENT", title: `${marker} reunion`, body: `${marker} event body`, eventAt: new Date(Date.now() + 30 * 86400000), location: `${marker} hall` } });
  const jobPost = await prisma.alumniPost.create({ data: { tenantId, authorId: alumnus.id, kind: "JOB", title: `${marker} job`, body: `${marker} job body`, status: "APPROVED" } });
  const comment = await prisma.alumniComment.create({ data: { tenantId, postId: post.id, authorId: alumnus.id, body: `${marker} comment` } });
  await prisma.alumniRsvp.create({ data: { tenantId, postId: post.id, userId: alumnus.id, status: "GOING" } });
  const pendingMentorship = await prisma.mentorshipRequest.create({ data: { tenantId, studentId: sc.s1.id, mentorId: alumnus.id, topic: `${marker} topic`, message: `${marker} mentorship message` } });
  const mentorship = await prisma.mentorshipRequest.create({ data: { tenantId, studentId: sc.s2.id, mentorId: alumnus.id, topic: `${marker} topic 2`, message: `${marker} message 2`, status: "PENDING_MENTOR" } });
  return {
    driver: driver.id, vehicle: vehicle.id, transportRoute: route.id, transportStop: stop.id, transportAssignment: assignment.id, transportTrip: trip.id,
    alumnus: alumnus.id, alumniPost: post.id, alumniJobPost: jobPost.id, alumniComment: comment.id, mentorshipPending: pendingMentorship.id, mentorship: mentorship.id,
  };
}

/** Tables to include in the "school B is untouched" snapshot. */
export const P2C_TABLES = ["Driver", "TransportVehicle", "TransportRoute", "TransportStop", "TransportAssignment", "TransportTrip", "TransportTripRider", "TransportPosition", "AlumniProfile", "AlumniPost", "AlumniComment", "AlumniRsvp", "MentorshipRequest"];
