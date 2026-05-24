"use client"

import * as React from "react"
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts"

import { useIsMobile } from "@/hooks/use-mobile"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group"

export const description = "An interactive area chart"

const chartData = [
  { date: "2024-04-01", contract: 222, transient: 150 },
  { date: "2024-04-02", contract: 97, transient: 180 },
  { date: "2024-04-03", contract: 167, transient: 120 },
  { date: "2024-04-04", contract: 242, transient: 260 },
  { date: "2024-04-05", contract: 373, transient: 290 },
  { date: "2024-04-06", contract: 301, transient: 340 },
  { date: "2024-04-07", contract: 245, transient: 180 },
  { date: "2024-04-08", contract: 409, transient: 320 },
  { date: "2024-04-09", contract: 59, transient: 110 },
  { date: "2024-04-10", contract: 261, transient: 190 },
  { date: "2024-04-11", contract: 327, transient: 350 },
  { date: "2024-04-12", contract: 292, transient: 210 },
  { date: "2024-04-13", contract: 342, transient: 380 },
  { date: "2024-04-14", contract: 137, transient: 220 },
  { date: "2024-04-15", contract: 120, transient: 170 },
  { date: "2024-04-16", contract: 138, transient: 190 },
  { date: "2024-04-17", contract: 446, transient: 360 },
  { date: "2024-04-18", contract: 364, transient: 410 },
  { date: "2024-04-19", contract: 243, transient: 180 },
  { date: "2024-04-20", contract: 89, transient: 150 },
  { date: "2024-04-21", contract: 137, transient: 200 },
  { date: "2024-04-22", contract: 224, transient: 170 },
  { date: "2024-04-23", contract: 138, transient: 230 },
  { date: "2024-04-24", contract: 387, transient: 290 },
  { date: "2024-04-25", contract: 215, transient: 250 },
  { date: "2024-04-26", contract: 75, transient: 130 },
  { date: "2024-04-27", contract: 383, transient: 420 },
  { date: "2024-04-28", contract: 122, transient: 180 },
  { date: "2024-04-29", contract: 315, transient: 240 },
  { date: "2024-04-30", contract: 454, transient: 380 },
  { date: "2024-05-01", contract: 165, transient: 220 },
  { date: "2024-05-02", contract: 293, transient: 310 },
  { date: "2024-05-03", contract: 247, transient: 190 },
  { date: "2024-05-04", contract: 385, transient: 420 },
  { date: "2024-05-05", contract: 481, transient: 390 },
  { date: "2024-05-06", contract: 498, transient: 520 },
  { date: "2024-05-07", contract: 388, transient: 300 },
  { date: "2024-05-08", contract: 149, transient: 210 },
  { date: "2024-05-09", contract: 227, transient: 180 },
  { date: "2024-05-10", contract: 293, transient: 330 },
  { date: "2024-05-11", contract: 335, transient: 270 },
  { date: "2024-05-12", contract: 197, transient: 240 },
  { date: "2024-05-13", contract: 197, transient: 160 },
  { date: "2024-05-14", contract: 448, transient: 490 },
  { date: "2024-05-15", contract: 473, transient: 380 },
  { date: "2024-05-16", contract: 338, transient: 400 },
  { date: "2024-05-17", contract: 499, transient: 420 },
  { date: "2024-05-18", contract: 315, transient: 350 },
  { date: "2024-05-19", contract: 235, transient: 180 },
  { date: "2024-05-20", contract: 177, transient: 230 },
  { date: "2024-05-21", contract: 82, transient: 140 },
  { date: "2024-05-22", contract: 81, transient: 120 },
  { date: "2024-05-23", contract: 252, transient: 290 },
  { date: "2024-05-24", contract: 294, transient: 220 },
  { date: "2024-05-25", contract: 201, transient: 250 },
  { date: "2024-05-26", contract: 213, transient: 170 },
  { date: "2024-05-27", contract: 420, transient: 460 },
  { date: "2024-05-28", contract: 233, transient: 190 },
  { date: "2024-05-29", contract: 78, transient: 130 },
  { date: "2024-05-30", contract: 340, transient: 280 },
  { date: "2024-05-31", contract: 178, transient: 230 },
  { date: "2024-06-01", contract: 178, transient: 200 },
  { date: "2024-06-02", contract: 470, transient: 410 },
  { date: "2024-06-03", contract: 103, transient: 160 },
  { date: "2024-06-04", contract: 439, transient: 380 },
  { date: "2024-06-05", contract: 88, transient: 140 },
  { date: "2024-06-06", contract: 294, transient: 250 },
  { date: "2024-06-07", contract: 323, transient: 370 },
  { date: "2024-06-08", contract: 385, transient: 320 },
  { date: "2024-06-09", contract: 438, transient: 480 },
  { date: "2024-06-10", contract: 155, transient: 200 },
  { date: "2024-06-11", contract: 92, transient: 150 },
  { date: "2024-06-12", contract: 492, transient: 420 },
  { date: "2024-06-13", contract: 81, transient: 130 },
  { date: "2024-06-14", contract: 426, transient: 380 },
  { date: "2024-06-15", contract: 307, transient: 350 },
  { date: "2024-06-16", contract: 371, transient: 310 },
  { date: "2024-06-17", contract: 475, transient: 520 },
  { date: "2024-06-18", contract: 107, transient: 170 },
  { date: "2024-06-19", contract: 341, transient: 290 },
  { date: "2024-06-20", contract: 408, transient: 450 },
  { date: "2024-06-21", contract: 169, transient: 210 },
  { date: "2024-06-22", contract: 317, transient: 270 },
  { date: "2024-06-23", contract: 480, transient: 530 },
  { date: "2024-06-24", contract: 132, transient: 180 },
  { date: "2024-06-25", contract: 141, transient: 190 },
  { date: "2024-06-26", contract: 434, transient: 380 },
  { date: "2024-06-27", contract: 448, transient: 490 },
  { date: "2024-06-28", contract: 149, transient: 200 },
  { date: "2024-06-29", contract: 103, transient: 160 },
  { date: "2024-06-30", contract: 446, transient: 400 },
]

const chartConfig = {
  revenue: {
    label: "Net parking revenue ($000s)",
  },
  contract: {
    label: "Contract / permit",
    color: "var(--primary)",
  },
  transient: {
    label: "Transient",
    color: "var(--primary)",
  },
} satisfies ChartConfig

export function ChartAreaInteractive() {
  const isMobile = useIsMobile()
  const [timeRange, setTimeRange] = React.useState("90d")

  React.useEffect(() => {
    if (isMobile) {
      setTimeRange("7d")
    }
  }, [isMobile])

  const filteredData = chartData.filter((item) => {
    const date = new Date(item.date)
    const referenceDate = new Date("2024-06-30")
    let daysToSubtract = 90
    if (timeRange === "30d") {
      daysToSubtract = 30
    } else if (timeRange === "7d") {
      daysToSubtract = 7
    }
    const startDate = new Date(referenceDate)
    startDate.setDate(startDate.getDate() - daysToSubtract)
    return date >= startDate
  })

  return (
    <Card className="@container/card">
      <CardHeader>
        <CardTitle>Gross parking revenue</CardTitle>
        <CardDescription>
          <span className="hidden @[540px]/card:block">
            Contract vs transient collections — trailing 3 months ($000s)
          </span>
          <span className="@[540px]/card:hidden">Trailing 3 months ($000s)</span>
        </CardDescription>
        <CardAction>
          <ToggleGroup
            multiple={false}
            value={timeRange ? [timeRange] : []}
            onValueChange={(value) => {
              setTimeRange(value[0] ?? "90d")
            }}
            variant="outline"
            className="hidden *:data-[slot=toggle-group-item]:px-4! @[767px]/card:flex"
          >
            <ToggleGroupItem value="90d">Last 3 months</ToggleGroupItem>
            <ToggleGroupItem value="30d">Last 30 days</ToggleGroupItem>
            <ToggleGroupItem value="7d">Last 7 days</ToggleGroupItem>
          </ToggleGroup>
          <Select
            value={timeRange}
            onValueChange={(value) => {
              if (value !== null) {
                setTimeRange(value)
              }
            }}
          >
            <SelectTrigger
              className="flex w-40 **:data-[slot=select-value]:block **:data-[slot=select-value]:truncate @[767px]/card:hidden"
              size="sm"
              aria-label="Select a value"
            >
              <SelectValue placeholder="Last 3 months" />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="90d" className="rounded-lg">
                Last 3 months
              </SelectItem>
              <SelectItem value="30d" className="rounded-lg">
                Last 30 days
              </SelectItem>
              <SelectItem value="7d" className="rounded-lg">
                Last 7 days
              </SelectItem>
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2 pt-4 sm:px-6 sm:pt-6">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[250px] w-full"
        >
          <AreaChart data={filteredData}>
            <defs>
              <linearGradient id="fillContract" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-contract)"
                  stopOpacity={1.0}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-contract)"
                  stopOpacity={0.1}
                />
              </linearGradient>
              <linearGradient id="fillTransient" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-transient)"
                  stopOpacity={0.8}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-transient)"
                  stopOpacity={0.1}
                />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
              tickFormatter={(value) => {
                const date = new Date(value)
                return date.toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })
              }}
            />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => {
                    return new Date(value).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })
                  }}
                  indicator="dot"
                />
              }
            />
            <Area
              dataKey="transient"
              type="natural"
              fill="url(#fillTransient)"
              stroke="var(--color-transient)"
              stackId="a"
            />
            <Area
              dataKey="contract"
              type="natural"
              fill="url(#fillContract)"
              stroke="var(--color-contract)"
              stackId="a"
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  )
}
