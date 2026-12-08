
import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

const token = () => getSession()?.token;

const call = (path, options = {}) =>
  apiRequest(path, {
    token: token(),
    ...options,
  });

const idPath = (id) => encodeURIComponent(id);

export async function getClassroomModules() {
  const result = await call("/classrooms/modules");
  return result.modules ?? [];
}

export async function listClassrooms() {
  const result = await call("/classrooms");
  return result.classrooms ?? [];
}

export async function createClassroom(payload) {
  const result = await call("/classrooms", {
    method: "POST",
    body: payload,
  });
  return result.classroom;
}

export async function getClassroom(id) {
  return call(`/classrooms/${idPath(id)}`);
}

export async function updateClassroom(id, payload) {
  const result = await call(`/classrooms/${idPath(id)}`, {
    method: "PATCH",
    body: payload,
  });

  return result.classroom;
}
export async function deleteClassroom(id) {
  return call(`/classrooms/${idPath(id)}`, {
    method: "DELETE",
  });
}

export async function joinClassroom(id) {
  return call(`/classrooms/${idPath(id)}/join`, {
    method: "POST",
  });
}

export async function leaveClassroom(id) {
  return call(`/classrooms/${idPath(id)}/leave`, {
    method: "POST",
  });
}

export async function getClassroomParticipants(id) {
  return call(`/classrooms/${idPath(id)}/participants`);
}

export async function removeClassroomParticipant(id, userId) {
  return call(
    `/classrooms/${idPath(id)}/participants/${idPath(userId)}`,
    { method: "DELETE" },
  );
}

export async function addClassroomFile(id, file) {
  const body = new FormData();
  body.append("file", file);

  return call(`/classrooms/${idPath(id)}/resources`, {
    method: "POST",
    body,
  });
}

export async function addClassroomLink(id, { url, name }) {
  return call(`/classrooms/${idPath(id)}/resources`, {
    method: "POST",
    body: { url, name },
  });
}

export async function deleteClassroomResource(id, resourceId) {
  return call(
    `/classrooms/${idPath(id)}/resources/${idPath(resourceId)}`,
    { method: "DELETE" },
  );
}

export async function downloadClassroomResource(resource) {
  const blob = await apiRequest(resource.url, {
    token: token(),
    responseType: "blob",
  });

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = resource.name || "classroom-resource";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
