terraform {
  required_providers {
    aws = { source = "hashicorp/aws" }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "time_zone" { type = string }
variable "domain" { type = string }
variable "zone_id" { type = string }
variable "image" { type = string }
variable "settings" { type = map(string) }
variable "secrets" {
  type      = map(string)
  sensitive = true
}
variable "front_door_key" {
  type      = string
  sensitive = true
}
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "private_subnet_ids" { type = list(string) }
variable "security_group_id" { type = string }
variable "database_ids" { type = list(string) }
variable "database_max" { type = number }
variable "size" { type = object({ api_min = number, api_max = number, workers = number }) }
variable "alarm_email" { type = string }

locals {
  id      = "sento-${var.name}"
  origin  = "origin-${var.name}.${var.domain}"
  nearest = "origin.${var.domain}"
}

# ── Load balancer. Only the front door may knock. ────────────────────────────

data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "balancer" {
  name        = "${local.id}-balancer"
  description = "Requests from CloudFront"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "cloudfront" {
  security_group_id = aws_security_group.balancer.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "to_servers" {
  security_group_id            = aws_security_group.balancer.id
  referenced_security_group_id = var.security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 4000
  to_port                      = 4000
}

resource "aws_vpc_security_group_ingress_rule" "from_balancer" {
  security_group_id            = var.security_group_id
  referenced_security_group_id = aws_security_group.balancer.id
  ip_protocol                  = "tcp"
  from_port                    = 4000
  to_port                      = 4000
}

resource "aws_lb" "this" {
  name                       = local.id
  load_balancer_type         = "application"
  subnets                    = var.public_subnet_ids
  security_groups            = [aws_security_group.balancer.id]
  drop_invalid_header_fields = true
  enable_deletion_protection = true
  # Live updates send a heartbeat every 25 seconds.
  idle_timeout = 120
}

resource "aws_lb_target_group" "api" {
  name                 = local.id
  vpc_id               = var.vpc_id
  target_type          = "ip"
  protocol             = "HTTP"
  port                 = 4000
  deregistration_delay = 30
  health_check {
    path                = "/readyz"
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_acm_certificate" "origin" {
  domain_name               = local.origin
  subject_alternative_names = [local.nearest]
  validation_method         = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "proof" {
  for_each        = toset([local.origin, local.nearest])
  zone_id         = var.zone_id
  allow_overwrite = true # both regions prove the shared name with the same record
  ttl             = 300
  name            = one([for o in aws_acm_certificate.origin.domain_validation_options : o.resource_record_name if o.domain_name == each.value])
  type            = one([for o in aws_acm_certificate.origin.domain_validation_options : o.resource_record_type if o.domain_name == each.value])
  records         = [one([for o in aws_acm_certificate.origin.domain_validation_options : o.resource_record_value if o.domain_name == each.value])]
}

resource "aws_acm_certificate_validation" "origin" {
  certificate_arn         = aws_acm_certificate.origin.arn
  validation_record_fqdns = [for r in aws_route53_record.proof : r.fqdn]
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.origin.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "front_door" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 1
  condition {
    http_header {
      http_header_name = "x-front-door"
      values           = [var.front_door_key]
    }
  }
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
}

resource "aws_route53_record" "origin" {
  zone_id = var.zone_id
  name    = local.origin
  type    = "A"
  alias {
    name                   = aws_lb.this.dns_name
    zone_id                = aws_lb.this.zone_id
    evaluate_target_health = true
  }
}

# One name for both regions: visitors reach the nearer one, or the other one when that is down.
resource "aws_route53_record" "nearest" {
  zone_id        = var.zone_id
  name           = local.nearest
  type           = "A"
  set_identifier = var.name
  latency_routing_policy { region = var.region }
  alias {
    name                   = aws_lb.this.dns_name
    zone_id                = aws_lb.this.zone_id
    evaluate_target_health = true
  }
}

# ── Secrets and logs ─────────────────────────────────────────────────────────

resource "aws_secretsmanager_secret" "server" {
  name = "${local.id}/server"
}

resource "aws_secretsmanager_secret_version" "server" {
  secret_id     = aws_secretsmanager_secret.server.id
  secret_string = jsonencode(var.secrets)
}

resource "aws_cloudwatch_log_group" "server" {
  name              = "/${local.id}/server"
  retention_in_days = 30
}

data "aws_iam_policy_document" "ecs" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "read_secrets" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.server.arn]
  }
}

resource "aws_iam_role" "start" {
  name               = "${local.id}-start"
  description        = "What it takes to start a server: pull the image, read the secrets, write logs"
  assume_role_policy = data.aws_iam_policy_document.ecs.json
}

resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "read_secrets" {
  role   = aws_iam_role.start.name
  policy = data.aws_iam_policy_document.read_secrets.json
}

# ── Containers ───────────────────────────────────────────────────────────────

resource "aws_ecs_cluster" "this" {
  name = local.id
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  # Naming the version means that a changed secret rolls the servers, instead of waiting for the next deploy.
  secret_refs = [for k in nonsensitive(keys(var.secrets)) : {
    name      = k
    valueFrom = "${aws_secretsmanager_secret.server.arn}:${k}::${aws_secretsmanager_secret_version.server.version_id}"
  }]
  container = {
    image = var.image
    # The image can also serve the web app. Here the CDN does that.
    environment            = concat([for k, v in var.settings : { name = k, value = v } if v != ""], [{ name = "WEB_DIR", value = "" }])
    secrets                = local.secret_refs
    readonlyRootFilesystem = true
    logConfiguration = {
      logDriver = "awslogs"
      options   = { awslogs-group = aws_cloudwatch_log_group.server.name, awslogs-region = var.region, awslogs-stream-prefix = "server" }
    }
  }
  # Runs before each new server, and is done in a moment when there is nothing to change. A migration must
  # leave the previous version working, because both run side by side during a deploy: add first, remove later.
  migrate = merge(local.container, { name = "migrate", essential = false, command = ["node", "dist/migrate.mjs"] })
  roles = {
    api    = { cpu = 1024, memory = 2048, count = var.size.api_min, health = "http://localhost:4000/readyz", ports = [{ containerPort = 4000 }] }
    worker = { cpu = 512, memory = 1024, count = var.size.workers, health = "http://localhost:9464/healthz", ports = [] }
  }
}

resource "aws_ecs_task_definition" "server" {
  for_each                 = local.roles
  family                   = "${local.id}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.start.arn
  container_definitions = jsonencode([local.migrate, merge(local.container, {
    name         = each.key
    essential    = true
    command      = ["node", "--enable-source-maps", "dist/main.mjs", each.key]
    portMappings = each.value.ports
    dependsOn    = [{ containerName = "migrate", condition = "SUCCESS" }]
    stopTimeout  = 30
    healthCheck = {
      command     = ["CMD", "node", "-e", "fetch('${each.value.health}').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
      interval    = 10
      timeout     = 5
      retries     = 3
      startPeriod = 20
    }
  })])
}

resource "aws_ecs_service" "server" {
  for_each                           = local.roles
  name                               = each.key
  cluster                            = aws_ecs_cluster.this.id
  task_definition                    = aws_ecs_task_definition.server[each.key].arn
  desired_count                      = each.value.count
  launch_type                        = "FARGATE"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  propagate_tags                     = "SERVICE"

  # A build that does not come up is taken back without anybody getting out of bed.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets         = var.private_subnet_ids
    security_groups = [var.security_group_id]
  }
  dynamic "load_balancer" {
    for_each = each.key == "api" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.api.arn
      container_name   = "api"
      container_port   = 4000
    }
  }
  depends_on = [aws_lb_listener_rule.front_door]
  lifecycle {
    ignore_changes = [desired_count] # the scaling below decides
  }
}

# ── Growing and shrinking ────────────────────────────────────────────────────

resource "aws_appautoscaling_target" "api" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.server["api"].name}"
  min_capacity       = var.size.api_min
  max_capacity       = var.size.api_max
  lifecycle {
    ignore_changes = [min_capacity] # the evening schedule moves it
  }
}

resource "aws_appautoscaling_policy" "cpu" {
  name               = "${local.id}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension
  resource_id        = aws_appautoscaling_target.api.resource_id
  target_tracking_scaling_policy_configuration {
    target_value       = 50
    scale_out_cooldown = 30
    scale_in_cooldown  = 300
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}

# Dinner comes every day at the same time. Be ready before it does, not three minutes into it.
resource "aws_appautoscaling_scheduled_action" "evening" {
  for_each = {
    before = { at = "cron(30 16 * * ? *)", min = min(var.size.api_min * 3, var.size.api_max) }
    after  = { at = "cron(30 23 * * ? *)", min = var.size.api_min }
  }
  name               = "${local.id}-${each.key}-dinner"
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension
  resource_id        = aws_appautoscaling_target.api.resource_id
  schedule           = each.value.at
  timezone           = var.time_zone
  scalable_target_action {
    min_capacity = each.value.min
    max_capacity = var.size.api_max
  }
}

# ── Alarms ───────────────────────────────────────────────────────────────────

resource "aws_sns_topic" "alarms" {
  name = "${local.id}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# Both programs write one JSON line per error: the API in numbers, the worker in words.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  name           = "${local.id}-errors"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ ($.level = \"error\") || ($.level = 50) }"
  metric_transformation {
    namespace     = "sento"
    name          = "${local.id}-errors"
    value         = "1"
    default_value = "0"
  }
}

locals {
  balancer = { LoadBalancer = aws_lb.this.arn_suffix }
  alarms = merge({
    errors    = { what = "Errors in the log", namespace = "sento", metric = "${local.id}-errors", stat = "Sum", above = 20, dimensions = {} }
    failing   = { what = "Requests answered with a server error", namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", above = 25, dimensions = local.balancer }
    slow      = { what = "One request in twenty takes over a second", namespace = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "p95", above = 1, dimensions = local.balancer }
    unhealthy = { what = "Servers that do not answer", namespace = "AWS/ApplicationELB", metric = "UnHealthyHostCount", stat = "Maximum", above = 0, dimensions = merge(local.balancer, { TargetGroup = aws_lb_target_group.api.arn_suffix }) }
    }, merge([for i, id in var.database_ids : {
      "database${i}-full" = { what = "Database near its largest size", namespace = "AWS/RDS", metric = "ServerlessDatabaseCapacity", stat = "Average", above = var.database_max * 0.85, dimensions = { DBClusterIdentifier = id } }
      "database${i}-lock" = { what = "Queries waiting for each other", namespace = "AWS/RDS", metric = "Deadlocks", stat = "Sum", above = 5, dimensions = { DBClusterIdentifier = id } }
  }]...))
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${local.id}-${each.key}"
  alarm_description   = each.value.what
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = startswith(each.value.stat, "p") ? null : each.value.stat
  extended_statistic  = startswith(each.value.stat, "p") ? each.value.stat : null
  dimensions          = each.value.dimensions
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.value.above
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# The worker sends live updates, refunds and payouts. Without one, nothing is lost, but everything waits.
resource "aws_cloudwatch_metric_alarm" "no_worker" {
  alarm_name          = "${local.id}-no-worker"
  alarm_description   = "No worker is running"
  namespace           = "ECS/ContainerInsights"
  metric_name         = "RunningTaskCount"
  statistic           = "Minimum"
  dimensions          = { ClusterName = aws_ecs_cluster.this.name, ServiceName = aws_ecs_service.server["worker"].name }
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  period              = 60
  evaluation_periods  = 3
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

output "origin" {
  value = local.origin
}

output "nearest_origin" {
  value = local.nearest
}
